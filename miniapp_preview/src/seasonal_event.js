// miniapp_preview/src/seasonal_event.js
// Seasonal hangar installation & event engine (New Year Tree -> reusable for other holidays + off-season Fortune Cookies).
import { profileStorage } from './profile_visuals.js';
import { isEn } from './i18n.js';
import { el } from './state_storage.js';
import { COSMETIC_TRAILS, equipCosmetic, readCosmeticsState, unlockCosmeticId, writeCosmeticsState } from './advent_cosmetics.js';
import { TREE_TRAIL_IDS, TREE_TOP_BADGE_ID, TREE_EVENT_END_AT, activeTreeSeasonId, treeSeasonDates, treeSeasonYearAt, sanitizeTreeRetire, mergeTreeRetireRecords, isTreeRetired, isTreeRetireOpen, isTreeEventOver, isTreeEventNotStarted } from './tree_retire.js';
import { CLASSES, CLASS_BY_ID, isClassUnlocked, pilotArtPath, pilotArtSlug } from './config_data.js';
import { isDevToolsEnabled, raidNowMs } from './dev_clock.js';
import { getTreeAssetUrl, getTreePackStatus, initTreePackLoader, TREE_PACK_PILOT_IDS } from './tree_pack.mjs';

export const SEASONAL_STORAGE_KEY = 'raid:seasonal';
export const ACTIVE_SEASON_ID = '2026_new_year'; // legacy first-season id; runtime resolves the season by date
// После 31 января новогоднее празднование окончено (решение владельца 2026-12-11,
// репорт с устройства: тост появлялся в феврале). Прогресс гирлянд начисляется тихо,
// но тост «зажглась гирлянда» больше не показывается. Конец привязан к id сезона:
// незнакомый (будущий) сезон тостов не лишается.
export const SEASON_CELEBRATION_END_AT = Object.freeze({
  '2026_new_year': TREE_EVENT_END_AT, // 2027-02-01T00:00:00Z
});
// Annual seasons celebrate until their own Feb 1 (resolved by date).
export function seasonCelebrationEndAt(seasonId, nowMs = raidNowMs()) {
  const currentId = activeTreeSeasonId(nowMs);
  if (seasonId === currentId) return treeSeasonDates(treeSeasonYearAt(nowMs)).endAt;
  return SEASON_CELEBRATION_END_AT[seasonId] ?? Infinity;
}
export const SEASON_STAGE_ORDER = { none: 0, artifact_found: 1, surprise_pending: 2, active: 3 };

const RACE_TO_CLASS_ID = {
  Human: 'adventurer',
  Orc: 'barbarian',
  Changeling: 'mage',
  Elf: 'ranger',
  Sauren: 'rogue',
  Dragonkin: 'paladin',
  Faun: 'priest',
  Halfling: 'raider',
  Dwarf: 'warrior',
  Werewolf: 'assassin',
};
const VALID_CLASS_IDS = new Set(Object.values(RACE_TO_CLASS_ID));

// Unique per-pilot holiday reactions (RU + EN) for Santa hats & mech card garlands.
export const FESTIVE_GEAR_QUOTES = {
  adventurer: {
    pilotRu: 'Дед', pilotRuGenitive: 'Деда', pilotEn: 'Old Man',
    hatRu: 'Вот это по-нашему! Настоящий Дед без красной шапки — просто механик с гаечным ключом.',
    hatEn: 'Now we are talking! An Old Man without a red Santa hat is just a mechanic with a wrench.',
    garlandRu: 'Обмотал «Авантюриста» лампочками — теперь скрипит не просто так, а по-новогоднему!',
    garlandEn: 'Wrapped Adventurer in fairy lights — now every squeak sounds festive!',
  },
  barbarian: {
    pilotRu: 'Штурмовик', pilotRuGenitive: 'Штурмовика', pilotEn: 'Assault',
    hatRu: 'Колпак мягкий, на разбеге не слетает — одобряю! Главное — помпон топором не срезать.',
    hatEn: 'Soft cap, stays put on a full charge — approved! Just gotta watch the axe around the pom-pom.',
    garlandRu: 'Огоньки на броне! Теперь монстры за километр увидят, кто несётся им вмазать!',
    garlandEn: 'Lights on the armor! Now monsters can see from a mile away who is charging right at them!',
  },
  mage: {
    pilotRu: 'Тактик', pilotRuGenitive: 'Тактика', pilotEn: 'Tactician',
    hatRu: 'Аэродинамика сомнительная, зато боевой дух ангара вырос на 18,4%. Оставляю.',
    hatEn: 'Questionable aerodynamics, yet hangar morale rose by 18.4%. I am keeping it.',
    garlandRu: 'Надеюсь, эта гирлянда не сидит на одной шине с мана-реактором… хотя мерцает ритмично.',
    garlandEn: 'Hope this garland is not wired into the mana bus… though the blink cadence is oddly soothing.',
  },
  ranger: {
    pilotRu: 'Биохимик', pilotRuGenitive: 'Биохимика', pilotEn: 'Biochemist',
    hatRu: 'Только не капните реагентом на белую опушку! Впрочем, в красной шапке склянки варить уютнее.',
    hatEn: 'Just do not drip reagent on the white trim! Honestly, brewing vials feels cozier in this hat.',
    garlandRu: 'Подсветили корпус — теперь все мои колбы переливаются, как праздничная витрина.',
    garlandEn: 'Lit up the hull — now every vial on my rig shimmers like a holiday display window.',
  },
  rogue: {
    pilotRu: 'Снабженец', pilotRuGenitive: 'Снабженца', pilotEn: 'Quartermaster',
    hatRu: 'Я по тёмным углам работаю, а вы мне белый помпон для демаскировки?! …Ладно, праздник же. И в неё удобно прятать лишние монеты.',
    hatEn: 'I work the shadows and you hand me a bright white pom-pom?! …Fine, it is the holidays. Plus it hides extra coins nicely.',
    garlandRu: 'Светящаяся гирлянда на мехе Вора — полный провал конспирации! Ладно, проведу по накладной как «аварийную подсветку склада».',
    garlandEn: 'Glowing lights on a Rogue rig totally blow my cover! Fine — I will log it as emergency warehouse lighting.',
  },
  paladin: {
    pilotRu: 'Термит', pilotRuGenitive: 'Термита', pilotEn: 'Thermite',
    hatRu: 'Красная, тёплая, сидит прямо между рожек шлема и не горит. Единственный декор, который я готов терпеть.',
    hatEn: 'Red, warm, sits neatly between my helmet horns, and refuses to catch fire. The one decoration I will tolerate.',
    garlandRu: 'Гирлянда на обшивке? Если начнёт искрить — скажу, что это штатный поджиг.',
    garlandEn: 'Fairy lights on the plating? If they start sparking, I am calling it standard ignition.',
  },
  priest: {
    pilotRu: 'Выживальщик', pilotRuGenitive: 'Выживальщика', pilotEn: 'Survivalist',
    hatRu: 'Голова в тепле — уже полпобеды! Зашил в подворот запасной бинт, на всякий случай.',
    hatEn: 'Warm head is half the battle! Stitched a spare bandage inside the cuff, just in case.',
    garlandRu: 'Огоньки на карточке согревают почти как кружка чая у костра. Одобряю!',
    garlandEn: 'These warm lights on my rig feel almost as good as hot tea by a campfire. Approved!',
  },
  raider: {
    pilotRu: 'Бронник', pilotRuGenitive: 'Бронника', pilotEn: 'Armorer',
    hatRu: 'На мой полированный шлем — плюшевый колпак?! …Хотя с белой опушкой смотрится на удивление солидно.',
    hatEn: 'A plush cap over my polished helmet?! …Actually, with the white fur trim it looks surprisingly sharp.',
    garlandRu: 'Если уж вешать гирлянду — то ровную, симметричную и с приличным запасом по напряжению!',
    garlandEn: 'If we are hanging lights on my armor, they had better be level, symmetrical, and properly grounded!',
  },
  warrior: {
    pilotRu: 'Проломщик', pilotRuGenitive: 'Проломщика', pilotEn: 'Breacher',
    hatRu: 'Еле натянул на свой котелок! Помпон смешно болтается, когда я сношу переборки.',
    hatEn: 'Barely stretched it over my bucket helmet! The pom-pom bobs wildly whenever I smash through bulkheads.',
    garlandRu: 'Теперь меня в третьем боксе точно не перепутают с опорной колонной — свечусь за версту!',
    garlandEn: 'Nobody in Bay Three will mistake me for a load-bearing pillar now — I glow from a mile away!',
  },
  assassin: {
    pilotRu: 'Перехватчик', pilotRuGenitive: 'Перехватчика', pilotEn: 'Interceptor',
    hatRu: 'Ярко-красная шапка с белым помпоном?! Это же ходячая мишень и полная демаскировка! …Ладно, праздник же — но только на этот сезон.',
    hatEn: 'A bright red cap with a white pom-pom?! That ruins every ounce of stealth! …Fine, it is the holidays — this season only.',
    garlandRu: 'Мигающие лампочки на стелс-мехе?! Координатор, ты издеваешься… хотя смотрится стильно, чёрт возьми.',
    garlandEn: 'Blinking fairy lights on a stealth mech?! Commander, you are mocking me… though it looks sharp, damn it.',
  },
};

let _hooks = {
  scheduleCloudSync: null,
  showCombatToast: null,
  onModalToggle: null,
  playAudio: null,
  getMusicTheme: null,
  setMusicTheme: null,
  hasNewYearMusicTrack: null,
  onMusicThemeChanged: null,
};
export function registerSeasonalHooks(hooks) {
  _hooks = { ..._hooks, ...(hooks || {}) };
}

let _combatToastTimer = 0;
export function showSeasonalCombatToast(message) {
  if (typeof _hooks.showCombatToast === 'function') {
    _hooks.showCombatToast(message);
  }
  const node = el('seasonal-combat-toast');
  if (!node || !message) return;
  node.textContent = message;
  node.hidden = false;
  node.classList.add('is-visible');
  if (_combatToastTimer) clearTimeout(_combatToastTimer);
  _combatToastTimer = setTimeout(() => {
    _combatToastTimer = 0;
    node.classList.remove('is-visible');
    node.hidden = true;
  }, 3400);
}

// 20 ornaments across 4 locations (5 per region), fitted inside the pine canopy of mech_garage_tree_bg.webp.
export const TREE_ORNAMENTS = [
  // Fire — Пылающая кузня
  { id: 'fire_orb',     region: 'fire',  x: 48.5, y: 24.5, color: '#ff7b3b', accent: '#ffe082', glyph: '🔥', pilot: 'Термит' },
  { id: 'fire_lantern', region: 'fire',  x: 51.0, y: 42.5, color: '#ff9a3c', accent: '#fff1b0', glyph: '🏮', pilot: 'Бронник' },
  { id: 'fire_ember',   region: 'fire',  x: 44.5, y: 57.5, color: '#ff5252', accent: '#ffd180', glyph: '♦',  pilot: 'Штурмовик' },
  { id: 'fire_anvil',   region: 'fire',  x: 55.8, y: 65.5, color: '#e67e22', accent: '#ffe082', glyph: '⚒',  pilot: 'Проломщик' },
  { id: 'fire_heart',   region: 'fire',  x: 45.5, y: 74.0, color: '#ff4757', accent: '#ffd54f', glyph: '❤',  pilot: 'Дед' },
  // Air — Небесный разлом
  { id: 'air_crystal',  region: 'air',   x: 51.8, y: 29.5, color: '#6ee7ff', accent: '#ffffff', glyph: '✦',  pilot: 'Тактик' },
  { id: 'air_icicle',   region: 'air',   x: 44.2, y: 40.5, color: '#9be7ff', accent: '#e3f7ff', glyph: '❄',  pilot: 'Перехватчик' },
  { id: 'air_chime',    region: 'air',   x: 56.2, y: 46.5, color: '#b388ff', accent: '#e1f5fe', glyph: '🔔', pilot: 'Наёмник' },
  { id: 'air_spark',    region: 'air',   x: 38.5, y: 61.5, color: '#53c7ff', accent: '#fff59d', glyph: '⚡', pilot: 'Тактик' },
  { id: 'air_feather',  region: 'air',   x: 60.2, y: 76.0, color: '#c5a3ff', accent: '#ffffff', glyph: '🪶', pilot: 'Перехватчик' },
  // Earth — Забытый лес
  { id: 'earth_cone',   region: 'earth', x: 46.5, y: 33.5, color: '#69f0ae', accent: '#ffd54f', glyph: '🌲', pilot: 'Биохимик' },
  { id: 'earth_lantern',region: 'earth', x: 41.5, y: 50.5, color: '#a5d64c', accent: '#fff59d', glyph: '🌿', pilot: 'Выживальщик' },
  { id: 'earth_acorn',  region: 'earth', x: 52.2, y: 54.5, color: '#d4a64a', accent: '#fff1a8', glyph: '🌰', pilot: 'Снабженец' },
  { id: 'earth_leaf',   region: 'earth', x: 60.5, y: 67.5, color: '#4ade80', accent: '#d9f99d', glyph: '🍀', pilot: 'Биохимик' },
  { id: 'earth_owl',    region: 'earth', x: 38.2, y: 71.5, color: '#e2e8f0', accent: '#fde047', glyph: '🦉', pilot: 'Выживальщик' },
  // Water — Затопленный храм
  { id: 'water_pearl',  region: 'water', x: 53.8, y: 36.5, color: '#38bdf8', accent: '#f0f9ff', glyph: '🫧', pilot: 'Снабженец' },
  { id: 'water_star',   region: 'water', x: 46.8, y: 48.0, color: '#67e8f9', accent: '#ffffff', glyph: '⭐', pilot: 'Дед' },
  { id: 'water_coral',  region: 'water', x: 58.5, y: 56.5, color: '#fb7185', accent: '#fde68a', glyph: '🪸', pilot: 'Наёмник' },
  { id: 'water_shell',  region: 'water', x: 48.2, y: 64.0, color: '#7dd3fc', accent: '#e0f2fe', glyph: '🐚', pilot: 'Бронник' },
  { id: 'water_angler', region: 'water', x: 53.0, y: 75.5, color: '#22d3ee', accent: '#fef08a', glyph: '💡', pilot: 'Проломщик' },
];
export const TREE_ORNAMENT_BY_ID = Object.fromEntries(TREE_ORNAMENTS.map(o => [o.id, o]));

export function ornamentArtUrl(id) {
  const packed = getTreeAssetUrl(id);
  if (packed) return packed;
  const map = typeof window !== 'undefined' ? window.RAID_ORNAMENT_ART : null;
  if (map && typeof map[id] === 'string' && map[id]) return map[id];
  return '';
}

let _preloadedTreeArtUrl = '';
function preloadGarageTreeArt() {
  if (typeof Image !== 'function') return;
  const ua = typeof navigator !== 'undefined' && typeof navigator.userAgent === 'string' ? navigator.userAgent : '';
  if (/jsdom/i.test(ua)) return;
  const url = garageTreeArtUrl();
  if (!url || _preloadedTreeArtUrl === url) return;
  _preloadedTreeArtUrl = url;
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    if (typeof img.decode === 'function') img.decode().catch(() => {});
  } catch {}
}

function garageTreeArtUrl() {
  const packed = getTreeAssetUrl('tree_bg');
  if (packed) return packed;
  if (typeof window !== 'undefined' && typeof window.RAID_GARAGE_TREE_ART === 'string' && window.RAID_GARAGE_TREE_ART) {
    return window.RAID_GARAGE_TREE_ART;
  }
  return '';
}

// The garage tree backdrop is a CSS background; point the CSS variable at the
// packed artwork once the tree pack is ready (stylesheet default is the plain
// garage background, so an empty value just drops the inline override).
function syncGarageTreeBackgroundVar() {
  if (typeof document === 'undefined') return;
  const url = garageTreeArtUrl();
  document.documentElement?.style.setProperty('--raid-garage-tree-background', url ? `url(${JSON.stringify(url)})` : '');
}

// Refined magitech fairy-light palette matching mech_garage_tree_bg.webp (warm champagne gold, amber, candlelight ivory & arcane frost cyan).
const FAIRY_PALETTE = [
  { c: '#ffe49c', g: 'warm' },
  { c: '#ffbe5c', g: 'amber' },
  { c: '#fff5d6', g: 'ivory' },
  { c: '#ffe08a', g: 'warm' },
  { c: '#96eeff', g: 'ice' },
  { c: '#ffbe5c', g: 'amber' },
  { c: '#fff3cc', g: 'ivory' },
  { c: '#ffe49c', g: 'warm' },
  { c: '#ffb380', g: 'copper' },
  { c: '#ffe49c', g: 'warm' },
  { c: '#96eeff', g: 'ice' },
  { c: '#fff5d6', g: 'ivory' },
];

function sampleGarlandStrand(pts, count, colorOffset = 0) {
  if (!pts.length) return [];
  if (count <= 1) {
    const pal = FAIRY_PALETTE[colorOffset % FAIRY_PALETTE.length];
    return [{ x: pts[0][0], y: pts[0][1], c: pal.c, g: pal.g }];
  }
  const segs = [];
  let total = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const d = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    segs.push([pts[i], pts[i + 1], d]);
    total += d;
  }
  const out = [];
  for (let k = 0; k < count; k++) {
    const target = (k / (count - 1)) * total;
    let acc = 0;
    for (const [p0, p1, d] of segs) {
      if (acc + d >= target || d === 0) {
        const t = d === 0 ? 0 : (target - acc) / d;
        const pal = FAIRY_PALETTE[(colorOffset + k) % FAIRY_PALETTE.length];
        out.push({
          x: Number((p0[0] + (p1[0] - p0[0]) * t).toFixed(2)),
          y: Number((p0[1] + (p1[1] - p0[1]) * t).toFixed(2)),
          c: pal.c,
          g: pal.g,
        });
        break;
      }
      acc += d;
    }
  }
  return out;
}

// Fine fairy lights tracing the 7 real painted bronze cable bands wrapping the pine tree in mech_garage_tree_bg.webp.
export const TREE_GARLAND_LIGHTS = [
  ...sampleGarlandStrand([[47.8, 24.4], [50.2, 23.4], [52.4, 22.5]], 4, 0),
  ...sampleGarlandStrand([[45.0, 30.4], [49.5, 29.0], [54.0, 27.6]], 5, 3),
  ...sampleGarlandStrand([[43.2, 37.3], [49.2, 35.4], [55.4, 33.4]], 6, 7),
  ...sampleGarlandStrand([[41.4, 45.8], [49.2, 43.6], [57.2, 41.2]], 7, 1),
  ...sampleGarlandStrand([[39.8, 55.8], [49.2, 53.3], [58.6, 50.8]], 8, 5),
  ...sampleGarlandStrand([[38.4, 67.0], [49.2, 63.8], [59.8, 60.6]], 9, 9),
  ...sampleGarlandStrand([[36.2, 78.2], [48.8, 74.5], [61.2, 70.9]], 10, 2),
];

// Progressive hangar-wide fairy-light zones aligned to the real railings, cables, moldings & stone arches of mech_garage_tree_bg.webp.
export const HANGAR_GARLAND_ZONES = [
  {
    id: 'tree_spiral',
    icon: '🎄',
    check: ev => (ev?.stats?.maxChain || 0) >= 6 || (ev?.items?.length || 0) >= 8,
    progress: ev => {
      const c = Math.min(6, ev?.stats?.maxChain || 0);
      return (ev?.items?.length || 0) >= 8 ? [6, 6] : [c, 6];
    },
    strands: [],
  },
  {
    id: 'lower_catwalks',
    icon: '🌉',
    check: ev => (ev?.stats?.maxChain || 0) >= 8,
    progress: ev => [Math.min(8, ev?.stats?.maxChain || 0), 8],
    strands: [
      sampleGarlandStrand([[22.6, 52.8], [28.2, 52.8], [31.6, 55.9], [35.0, 59.1]], 10, 0),
      sampleGarlandStrand([[77.2, 55.4], [71.8, 56.2], [68.4, 59.4], [65.0, 62.6]], 10, 2),
      sampleGarlandStrand([[40.0, 84.7], [45.0, 85.1], [50.0, 85.2], [55.0, 85.1], [60.0, 84.7]], 12, 4),
    ],
  },
  {
    id: 'upper_balconies',
    icon: '🏛',
    check: ev => (ev?.stats?.chains5Plus || 0) >= 10,
    progress: ev => [Math.min(10, ev?.stats?.chains5Plus || 0), 10],
    strands: [
      sampleGarlandStrand([[29.8, 27.2], [34.3, 27.2], [38.8, 27.2]], 7, 1),
      sampleGarlandStrand([[70.8, 32.2], [64.8, 32.2], [58.8, 32.2]], 7, 3),
      sampleGarlandStrand([[29.6, 29.8], [35.8, 29.8], [42.0, 29.8]], 7, 6),
      sampleGarlandStrand([[30.8, 42.6], [33.4, 41.0], [35.8, 37.8], [37.4, 33.8], [38.0, 30.8]], 7, 8),
      sampleGarlandStrand([[69.6, 48.0], [68.5, 43.2], [66.2, 38.6], [63.2, 35.4]], 6, 10),
    ],
  },
  {
    id: 'pillars_conduits',
    icon: '⚙️',
    check: ev => (ev?.stats?.tilesCleared || 0) >= 120,
    progress: ev => [Math.min(120, ev?.stats?.tilesCleared || 0), 120],
    strands: [
      sampleGarlandStrand([[29.4, 83.2], [29.6, 76.8], [29.8, 70.6], [30.6, 65.8], [32.0, 64.0], [33.3, 66.0], [33.5, 72.2], [33.5, 78.6]], 10, 0),
      sampleGarlandStrand([[70.6, 83.2], [70.4, 76.8], [70.1, 70.6], [69.3, 65.8], [68.0, 64.0], [66.7, 66.0], [66.5, 72.2], [66.5, 78.6]], 10, 3),
      sampleGarlandStrand([[23.4, 21.8], [29.6, 21.8]], 5, 5),
      sampleGarlandStrand([[76.6, 21.8], [70.4, 21.8]], 5, 7),
    ],
  },
  {
    id: 'upper_cables',
    icon: '⚡',
    check: ev => (ev?.stats?.maxChain || 0) >= 10,
    progress: ev => [Math.min(10, ev?.stats?.maxChain || 0), 10],
    strands: [
      sampleGarlandStrand([[30.6, 15.8], [32.2, 17.6], [34.2, 17.9], [36.2, 16.4], [37.8, 13.8], [39.2, 10.4]], 8, 2),
      sampleGarlandStrand([[69.4, 17.6], [67.2, 17.0], [64.8, 15.2], [62.6, 12.8], [60.2, 9.8]], 8, 4),
      sampleGarlandStrand([[31.2, 12.2], [33.4, 13.5], [35.6, 12.5], [37.4, 10.0]], 5, 7),
      sampleGarlandStrand([[68.8, 14.2], [66.4, 13.4], [64.0, 11.8], [61.8, 9.8]], 5, 9),
    ],
  },
  {
    id: 'grand_arch',
    icon: '👑',
    check: ev => (ev?.stats?.maxChain || 0) >= 12 || (ev?.stats?.specialsKilled || 0) >= 8,
    progress: ev => {
      const chainCur = Math.min(12, ev?.stats?.maxChain || 0);
      const specCur = Math.min(8, ev?.stats?.specialsKilled || 0);
      return (specCur / 8) > (chainCur / 12) ? [specCur, 8] : [chainCur, 12];
    },
    strands: [
      sampleGarlandStrand([[29.8, 21.2], [30.2, 18.0], [31.2, 15.2], [32.8, 12.8], [35.0, 10.8], [37.8, 9.4], [41.4, 7.6], [45.6, 6.2], [50.0, 5.8]], 12, 0),
      sampleGarlandStrand([[70.2, 21.2], [69.8, 18.0], [68.8, 15.2], [67.2, 12.8], [65.0, 10.8], [62.2, 9.4], [58.6, 7.6], [54.4, 6.2]], 11, 2),
      sampleGarlandStrand([[25.4, 21.0], [26.0, 17.6], [27.2, 14.4], [29.0, 11.6], [31.2, 9.4]], 7, 5),
      sampleGarlandStrand([[74.6, 21.0], [74.0, 17.6], [72.8, 14.4], [71.0, 11.6], [68.8, 9.4]], 7, 8),
    ],
  },
];

// 7-day weekly event quest chain unlocking all 6 finger trails + crowning Star.
export const SEASONAL_WEEK_DAYS = [
  { day: 1, rewardTrail: 'trail_frost_mist',  bonusOrnaments: 1, check: ev => ev.items.length >= 2,                                progress: ev => [Math.min(2, ev.items.length), 2] },
  { day: 2, rewardTrail: 'trail_stardust',    bonusOrnaments: 0, check: ev => countUniqueRegions(ev) >= 2,                         progress: ev => [Math.min(2, countUniqueRegions(ev)), 2] },
  { day: 3, rewardTrail: 'trail_ember_comet', bonusOrnaments: 1, check: ev => (ev.stats?.specialsKilled || 0) >= 3,                progress: ev => [Math.min(3, ev.stats?.specialsKilled || 0), 3] },
  { day: 4, rewardTrail: 'trail_neon_blade',  bonusOrnaments: 0, check: ev => (ev.stats?.maxChain || 0) >= 8,                      progress: ev => [Math.min(8, ev.stats?.maxChain || 0), 8] },
  { day: 5, rewardTrail: '',                  bonusOrnaments: 2, check: ev => countUniqueRegions(ev) >= 3,                         progress: ev => [Math.min(3, countUniqueRegions(ev)), 3] },
  { day: 6, rewardTrail: 'trail_sparkler',    bonusOrnaments: 0, check: ev => ev.items.length >= 12,                               progress: ev => [Math.min(12, ev.items.length), 12] },
  { day: 7, rewardTrail: 'trail_firework',    bonusOrnaments: 0, star: true, check: ev => ev.items.length >= 16 || countUniqueRegions(ev) >= 4, progress: ev => [Math.min(16, ev.items.length), 16] },
];

// Backup ornament-count milestones so players can also unlock every trail just by decorating the tree.
export const TREE_MILESTONES = [
  { count: 3,  trail: 'trail_frost_mist' },
  { count: 6,  trail: 'trail_stardust' },
  { count: 9,  trail: 'trail_ember_comet' },
  { count: 12, trail: 'trail_neon_blade' },
  { count: 16, trail: 'trail_sparkler' },
  { count: 20, trail: 'trail_firework', star: true },
];

// Previously shipped cookie texts remain available to preserve old favorites and saves.
const LEGACY_FORTUNE_QUOTES = [
  { id: 1,  ru: 'Самая длинная цепочка начинается с плитки, которую все остальные не заметили.', en: 'The longest chain begins with the tile everyone else overlooked.' },
  { id: 2,  ru: 'Удачный ход — это не везение, а спокойствие за секунду до удара.', en: 'A lucky turn is not chance, but calm one second before the strike.' },
  { id: 3,  ru: 'Даже старая броня держит удар, если пилот не опускает щит.', en: 'Even worn armor holds the line when the pilot refuses to drop the shield.' },
  { id: 4,  ru: 'Сегодня портал откроет тебе больше золота, чем черепов — если не пожадничаешь.', en: 'Today the portal offers more gold than skulls — if you do not overreach.' },
  { id: 5,  ru: 'Дед говорит: «Когда не знаешь, что собирать — собирай щиты. Живым считать очки приятнее».', en: 'Old Man says: "When in doubt, link shields. Counting points is nicer while alive."' },
  { id: 6,  ru: 'Иногда лучший удар — вовремя выпитая аптечка.', en: 'Sometimes the strongest strike is a potion drunk right on time.' },
  { id: 7,  ru: 'Не бойся босса, пока в обойме заряжен хоть один навык.', en: 'Never fear a boss while even one skill sits charged in the bay.' },
  { id: 8,  ru: 'В хаосе падающих плиток всегда прячется один идеальный ход.', en: 'Inside the chaos of falling tiles, one clean move is always hiding.' },
  { id: 9,  ru: 'Тот, кто проверяет особенности особого врага до хода, живёт вдвое дольше.', en: 'Whoever inspects a special enemy before moving lives twice as long.' },
  { id: 10, ru: 'Улыбнись: прямо сейчас где-то в ангаре механик ищет гаечный ключ, который лежит у него в руке.', en: 'Smile: somewhere in the hangar a mechanic is looking for the wrench in his own hand.' },
  { id: 11, ru: 'Маленький шаг каждый день наряжает даже самую гигантскую ёлку.', en: 'One small step each day decorates even the tallest tree.' },
  { id: 12, ru: 'Лич боится не самого острого меча, а тихой капли яда в конце хода.', en: 'A Lich fears not the sharpest blade, but a quiet drop of poison at turn’s end.' },
  { id: 13, ru: 'Твоё следующее «ещё один разок» может оказаться новым личным рекордом.', en: 'Your next "just one more run" may turn into a brand-new personal record.' },
  { id: 14, ru: 'Смелость — это пойти в чужой сид «Подержи моё пиво» и всё равно победить.', en: 'Courage is stepping into someone else’s seed and beating it anyway.' },
  { id: 15, ru: 'Не торопись с мечами, если монеты уже шепчут о новом магазине.', en: 'Do not rush the swords when coins are already whispering of a shop.' },
  { id: 16, ru: 'Настоящая магия стали — когда всё складывается в одну искрящуюся дугу.', en: 'True magitech is when everything clicks into one sparking arc.' },
  { id: 17, ru: 'Сегодня тебе повезёт в мелочах, из которых складывается отличный день.', en: 'Today luck will find you in the small details that build a great day.' },
  { id: 18, ru: 'Если план рассыпался — значит, на доске освободилось место для плана получше.', en: 'If a plan crumbles, the board just cleared space for a better one.' },
  { id: 19, ru: 'Хороший чай в термосе и тёплый ангар лечат лучше любого зелья.', en: 'Hot tea in a thermos and a warm hangar heal better than any potion.' },
  { id: 20, ru: 'У каждого пилота свой стиль — но побеждает тот, кто слышит ритм поля.', en: 'Every pilot has a style — yet victory belongs to the one who hears the board’s rhythm.' },
  { id: 21, ru: 'Искры под пальцем — знак, что реактор работает на полную мощность.', en: 'Sparks beneath your fingertip mean the reactor is humming at full power.' },
  { id: 22, ru: 'Недооценённый ход на 3 плитки часто спасает забег лучше жадной десятки.', en: 'A humble 3-tile move often saves a run better than a greedy ten.' },
  { id: 23, ru: 'Трудная волна скоро отступит — и принесёт за собой трофей.', en: 'A rough wave will soon recede — and leave a trophy behind.' },
  { id: 24, ru: 'Дед шепчет: «Присмотрись к углам поля — лучшие комбинации прячутся там».', en: 'Old Man whispers: "Watch the board corners — the finest combos hide there."' },
  { id: 25, ru: 'Даже самый грозный шторм когда-нибудь становится красивым фейерверком.', en: 'Even the fiercest storm eventually turns into fireworks.' },
  { id: 26, ru: 'Хорошее настроение — лучший бафф на весь день без перезарядки.', en: 'A good mood is the best all-day buff, with zero cooldown.' },
  { id: 27, ru: 'Кто умеет отступить в Гараж и выдохнуть, возвращается в бой вдвое сильнее.', en: 'Whoever knows when to pause in the Hangar returns twice as sharp.' },
  { id: 28, ru: 'Твоя следующая находка будет ярче предыдущей.', en: 'Your next discovery will shine brighter than the last.' },
  { id: 29, ru: 'Секрет долголетия в рейде прост: не жалей зелье на 15% здоровья.', en: 'The secret to longevity in a raid is simple: never hoard a potion at 15% HP.' },
  { id: 30, ru: 'Когда в ангаре горят огоньки, даже монстры в разломе становятся чуточку добрее.', en: 'When hangar lights glow warm, even rift monsters seem a touch gentler.' },
  { id: 31, ru: 'Пусть эта неделя принесёт тебе столько же приятных сюрпризов, сколько звёзд над ангаром.', en: 'May this week bring as many pleasant surprises as stars above the hangar.' },
  { id: 32, ru: 'Ты уже прошёл дальше, чем думал в самом начале. Так держать, командир!', en: 'You have already come farther than you expected at the start. Keep going, Commander!' },
  { id: 33, ru: 'Спешка — самый дорогой способ сэкономить две секунды.', en: 'Haste is the most expensive way to save two seconds.' },
  { id: 34, ru: 'Везение — это имя, которое люди дают чужой подготовке.', en: 'Luck is the name people give to someone else’s preparation.' },
  { id: 35, ru: 'Не путай шум вокруг с движением вперёд.', en: 'Do not confuse noise around you with forward motion.' },
  { id: 36, ru: 'Холодная голова режет глубже самого острого клинка.', en: 'A cool head cuts deeper than the sharpest blade.' },
  { id: 37, ru: 'Тот, кто ищет идеальный момент, обычно наблюдает, как другие уже закончили.', en: 'He who waits for the perfect moment usually watches others finish.' },
  { id: 38, ru: 'Сложнее всего отказаться не от плохого решения, а от почти хорошего.', en: 'The hardest thing to give up is not a bad choice, but an almost-good one.' },
  { id: 39, ru: 'Чем тише человек делает своё дело, тем громче говорит результат.', en: 'The quieter the craft, the louder the result.' },
  { id: 40, ru: 'Опыт — это фонарь, который светит назад, но всё равно помогает не споткнуться впереди.', en: 'Experience is a lantern shining backward that still keeps you from tripping ahead.' },
  { id: 41, ru: 'Не всё, что блестит, стоит поднимать — и не всё, что в пыли, стоит оставлять.', en: 'Not everything that gleams is worth lifting — nor everything dusty worth leaving.' },
  { id: 42, ru: 'Мастер отличается от новичка тем, сколько лишних движений он перестал делать.', en: 'A master differs from a novice by how many wasted moves he stopped making.' },
  { id: 43, ru: 'Когда ветер встречный, не обязательно жать на газ — иногда достаточно развернуть парус.', en: 'Into a headwind, you do not need more throttle — sometimes you just trim the sail.' },
  { id: 44, ru: 'Надёжность скучна ровно до той секунды, пока всё остальное не откажет.', en: 'Reliability looks boring right up until the second everything else fails.' },
  { id: 45, ru: 'Сомнение — плохой капитан, но отличный штурман.', en: 'Doubt makes a poor captain, yet an excellent navigator.' },
  { id: 46, ru: 'Большие победы почти всегда состоят из незаметных правильных мелочей.', en: 'Great victories are almost always built from quiet, unremarkable details.' },
  { id: 47, ru: 'Тот, кто умеет вовремя остановиться, обычно заходит дальше всех.', en: 'Whoever knows when to stop usually goes the farthest.' },
  { id: 48, ru: 'Самая крепкая стена — та, которую ты сам построил в голове до первой попытки.', en: 'The thickest wall is the one you built in your mind before the first try.' },
  { id: 49, ru: 'Случайность любит тех, кто оставил ей место, но не отдал ей штурвал.', en: 'Chance favors those who leave it room without handing it the helm.' },
  { id: 50, ru: 'Проигрыш учит за минуту тому, на что у победы уходят месяцы.', en: 'Defeat teaches in a minute what victory takes months to explain.' },
  { id: 51, ru: 'Трудно сбить с пути того, кто знает, зачем вышел из дома.', en: 'It is hard to derail someone who remembers why he set out.' },
  { id: 52, ru: 'Хороший инструмент не делает работу за тебя — он перестаёт тебе мешать.', en: 'A good tool does not do the work for you — it stops getting in your way.' },
  { id: 53, ru: 'Не обещай себе завтра того, на что не хватает честности сегодня.', en: 'Do not promise yourself tomorrow what you lack the honesty to face today.' },
  { id: 54, ru: 'Самый короткий путь часто оказывается самым длинным, если идти по нему с закрытыми глазами.', en: 'The shortest road often becomes the longest when walked with eyes shut.' },
  { id: 55, ru: 'Терпение — это не ожидание, а умение сохранять форму, пока ждёшь.', en: 'Patience is not waiting; it is keeping your edge while you wait.' },
  { id: 56, ru: 'Если задача кажется невозможной, значит, ты ещё не разобрал её на три скучные.', en: 'If a task looks impossible, you have not yet broken it into three boring ones.' },
  { id: 57, ru: 'Храбрость — не отсутствие страха, а решение не отдавать ему пульт управления.', en: 'Courage is not the absence of fear, but refusing to hand it the controls.' },
  { id: 58, ru: 'Любая крепость падает не от последнего удара, а от всех предыдущих.', en: 'No fortress falls from the final blow alone, but from every blow before it.' },
  { id: 59, ru: 'Чем меньше суеты в начале, тем меньше починки в конце.', en: 'The less fuss at the start, the less repair at the finish.' },
  { id: 60, ru: 'Уметь вовремя посмеяться над промахом — половина брони от невезения.', en: 'Laughing off a miss on time is half the armor against bad luck.' },
  { id: 61, ru: 'Не спорь с течением, если можешь перешагнуть ручей.', en: 'Do not wrestle the current when you can simply step across the stream.' },
  { id: 62, ru: 'Хороший вопрос стоит десяти поспешных ответов.', en: 'One sharp question outweighs ten hasty answers.' },
  { id: 63, ru: 'Побеждает не тот, кто не ошибается, а тот, кто быстрее всех чинит последствия.', en: 'Victory goes not to the faultless, but to whoever mends the aftermath fastest.' },
  { id: 64, ru: 'Запас прочности виден не на параде, а в грозу.', en: 'True margin of safety shows not on parade, but in a storm.' },
  { id: 65, ru: 'Иногда шаг в сторону открывает вид, ради которого стоило пройти полдороги.', en: 'Sometimes one step aside reveals the view worth half the journey.' },
  { id: 66, ru: 'Тяжёлый день заканчивается так же точно, как и лёгкий — в полночь.', en: 'A hard day ends on the exact same schedule as an easy one — at midnight.' },
  { id: 67, ru: 'Простота — это сложность, с которой наконец убрали всё лишнее.', en: 'Simplicity is complexity after everything unnecessary was finally stripped away.' },
  { id: 68, ru: 'Не измеряй свой путь чужой линейкой — у каждого свой рельеф.', en: 'Do not measure your road with another man’s ruler — every terrain differs.' },
  { id: 69, ru: 'Самая честная проверка плана — первые пять секунд после того, как он пошёл не так.', en: 'The truest test of a plan is the first five seconds after it goes sideways.' },
  { id: 70, ru: 'Маленькая искра в нужной точке заменяет целый склад пороха.', en: 'One small spark in the right spot replaces an entire powder magazine.' },
  { id: 71, ru: 'Точность приходит тогда, когда перестаёшь доказывать скорость.', en: 'Precision arrives the moment you stop trying to prove speed.' },
  { id: 72, ru: 'Кто смотрит только на вершину, часто пропускает ступеньку под ногой.', en: 'Whoever stares only at the summit often misses the step beneath his boot.' },
  { id: 73, ru: 'Спокойствие заразительно не меньше паники — просто ему нужно на три секунды больше.', en: 'Calm is just as contagious as panic — it simply needs three seconds longer.' },
  { id: 74, ru: 'Хорошая привычка незаметна, пока однажды не вытянет тебя из ямы.', en: 'A good habit goes unnoticed until the day it pulls you out of a pit.' },
  { id: 75, ru: 'Дорогу находит не карта, а тот, кто сверяет её с землёй.', en: 'The map does not find the road — the traveler who checks it against the ground does.' },
  { id: 76, ru: 'Упрямство без наблюдения — это просто способ копать глубже в том же месте.', en: 'Stubbornness without observation is just digging deeper in the wrong spot.' },
  { id: 77, ru: 'Если всё даётся слишком легко — проверь, в ту ли сторону ты идёшь.', en: 'When everything feels suspiciously easy, check whether you are facing the right way.' },
  { id: 78, ru: 'Редкий талант — вовремя не вмешиваться туда, что уже работает.', en: 'It is a rare gift not to meddle with something already working.' },
  { id: 79, ru: 'Сила удара важна, но время удара решает исход.', en: 'Force matters, yet timing decides the outcome.' },
  { id: 80, ru: 'Даже тупой карандаш надёжнее самой острой памяти.', en: 'Even a blunt pencil outlasts the sharpest memory.' },
  { id: 81, ru: 'Не жди вдохновения — оно почти всегда приходит на звук уже начатой работы.', en: 'Do not wait for inspiration — it usually shows up to the sound of work already begun.' },
  { id: 82, ru: 'Чужая удача кажется лёгкой только с трибуны.', en: 'Someone else’s luck looks effortless only from the stands.' },
  { id: 83, ru: 'Там, где кончается привычка, начинается настоящий выбор.', en: 'Where habit ends, real choice begins.' },
  { id: 84, ru: 'Хороший день редко начинается идеальным — он становится таким по дороге.', en: 'A good day rarely starts out perfect — it becomes one along the way.' },
];


// Primary-text quotations and traditional sayings, added as a fresh pool so
// existing opened/favorited fortune IDs keep their original meaning.
const AUTHORED_FORTUNE_QUOTES = [
  { id: 101, ru: 'Путь в тысячу ли начинается с шага под ногами.', en: 'A journey of a thousand li begins beneath one’s feet.', authorRu: 'Лао-цзы', authorEn: 'Laozi', sourceRu: '«Дао дэ цзин», глава 64', sourceEn: 'Tao Te Ching, ch. 64' },
  { id: 102, ru: 'Знающий других мудр; знающий себя просветлён.', en: 'Knowing others is wisdom; knowing yourself is enlightenment.', authorRu: 'Лао-цзы', authorEn: 'Laozi', sourceRu: '«Дао дэ цзин», глава 33', sourceEn: 'Tao Te Ching, ch. 33' },
  { id: 103, ru: 'Не делай другим того, чего не желаешь себе.', en: 'Do not do to others what you would not wish for yourself.', authorRu: 'Конфуций', authorEn: 'Confucius', sourceRu: '«Лунь юй», 15.24', sourceEn: 'Analects, 15.24' },
  { id: 104, ru: 'Увидев достойного, стремись стать ему равным; увидев недостойного — исследуй себя.', en: 'When you meet someone worthy, seek to equal them; when you meet the unworthy, examine yourself.', authorRu: 'Конфуций', authorEn: 'Confucius', sourceRu: '«Лунь юй», 4.17', sourceEn: 'Analects, 4.17' },
  { id: 105, ru: 'Знай противника и знай себя — и не окажешься в опасности даже в сотне сражений.', en: 'Know your enemy and know yourself, and you need not fear the result of a hundred battles.', authorRu: 'Сунь-цзы', authorEn: 'Sun Tzu', sourceRu: '«Искусство войны», глава 3', sourceEn: 'The Art of War, ch. 3' },
  { id: 106, ru: 'Жизнь без размышления о ней не стоит того, чтобы её прожить.', en: 'The unexamined life is not worth living.', authorRu: 'Сократ', authorEn: 'Socrates', sourceRu: 'Платон, «Апология Сократа», 38a', sourceEn: 'Plato, Apology, 38a' },
  { id: 107, ru: 'Начало — важнейшая часть любого дела.', en: 'The beginning is the most important part of any work.', authorRu: 'Платон', authorEn: 'Plato', sourceRu: '«Государство», книга II, 377a', sourceEn: 'Republic, Book II, 377a' },
  { id: 108, ru: 'Природа ничего не делает напрасно.', en: 'Nature does nothing in vain.', authorRu: 'Аристотель', authorEn: 'Aristotle', sourceRu: '«Политика», I.2', sourceEn: 'Politics, I.2' },
  { id: 109, ru: 'Одни вещи зависят от нас, другие — нет.', en: 'Some things are up to us; others are not.', authorRu: 'Эпиктет', authorEn: 'Epictetus', sourceRu: '«Энхиридион», 1', sourceEn: 'Enchiridion, 1' },
  { id: 110, ru: 'Людей тревожат не сами события, а их суждения о событиях.', en: 'People are disturbed not by things, but by the judgments they make about them.', authorRu: 'Эпиктет', authorEn: 'Epictetus', sourceRu: '«Энхиридион», 5', sourceEn: 'Enchiridion, 5' },
  { id: 111, ru: 'Душа окрашивается цветом своих мыслей.', en: 'The soul is dyed the color of its thoughts.', authorRu: 'Марк Аврелий', authorEn: 'Marcus Aurelius', sourceRu: '«Размышления», 5.16', sourceEn: 'Meditations, 5.16' },
  { id: 112, ru: 'Хватит спорить о том, каким должен быть хороший человек. Будь им.', en: 'Stop arguing about what a good person should be. Be one.', authorRu: 'Марк Аврелий', authorEn: 'Marcus Aurelius', sourceRu: '«Размышления», 10.16', sourceEn: 'Meditations, 10.16' },
  { id: 113, ru: 'Ты можешь уединиться внутри себя — там найдёшь покой.', en: 'You can retire into yourself whenever you choose, and find peace there.', authorRu: 'Марк Аврелий', authorEn: 'Marcus Aurelius', sourceRu: '«Размышления», 4.3', sourceEn: 'Meditations, 4.3' },
  { id: 114, ru: 'Мы чаще страдаем в воображении, чем наяву.', en: 'We suffer more often in imagination than in reality.', authorRu: 'Сенека', authorEn: 'Seneca', sourceRu: '«Нравственные письма к Луцилию», 13.4', sourceEn: 'Moral Letters to Lucilius, 13.4' },
  { id: 115, ru: 'Не потому мы не решаемся, что трудно; трудно потому, что мы не решаемся.', en: 'It is not because things are difficult that we do not dare; they are difficult because we do not dare.', authorRu: 'Сенека', authorEn: 'Seneca', sourceRu: '«Нравственные письма к Луцилию», 104.26', sourceEn: 'Moral Letters to Lucilius, 104.26' },
  { id: 116, ru: 'Препятствие на пути становится самим путём.', en: 'The impediment to action advances action. What stands in the way becomes the way.', authorRu: 'Марк Аврелий', authorEn: 'Marcus Aurelius', sourceRu: '«Размышления», 5.20', sourceEn: 'Meditations, 5.20' },
  { id: 117, ru: 'Главное — будь верен самому себе.', en: 'This above all: to thine own self be true.', authorRu: 'Уильям Шекспир', authorEn: 'William Shakespeare', sourceRu: '«Гамлет», акт I, сцена 3', sourceEn: 'Hamlet, Act I, Scene 3' },
  { id: 118, ru: 'Весь мир — театр, а люди в нём — актёры.', en: 'All the world’s a stage, and all the men and women merely players.', authorRu: 'Уильям Шекспир', authorEn: 'William Shakespeare', sourceRu: '«Как вам это понравится», акт II, сцена 7', sourceEn: 'As You Like It, Act II, Scene 7' },
  { id: 119, ru: 'Мы знаем, кто мы, но не знаем, кем можем стать.', en: 'We know what we are, but know not what we may be.', authorRu: 'Уильям Шекспир', authorEn: 'William Shakespeare', sourceRu: '«Гамлет», акт IV, сцена 5', sourceEn: 'Hamlet, Act IV, Scene 5' },
  { id: 120, ru: 'Некоторые рождаются великими, некоторые достигают величия, а на некоторых оно сваливается.', en: 'Some are born great, some achieve greatness, and some have greatness thrust upon them.', authorRu: 'Уильям Шекспир', authorEn: 'William Shakespeare', sourceRu: '«Двенадцатая ночь», акт II, сцена 5', sourceEn: 'Twelfth Night, Act II, Scene 5' },
  { id: 121, ru: 'До этой минуты я и не знала себя.', en: 'Till this moment, I never knew myself.', authorRu: 'Джейн Остин', authorEn: 'Jane Austen', sourceRu: '«Гордость и предубеждение», глава 36', sourceEn: 'Pride and Prejudice, ch. 36' },
  { id: 122, ru: 'Нет очарования сильнее сердечной доброты.', en: 'There is no charm equal to tenderness of heart.', authorRu: 'Джейн Остин', authorEn: 'Jane Austen', sourceRu: '«Эмма», том II, глава 13', sourceEn: 'Emma, Vol. II, ch. 13' },
  { id: 123, ru: 'Ты пронзаешь мне душу. Я наполовину в муке, наполовину в надежде.', en: 'You pierce my soul. I am half agony, half hope.', authorRu: 'Джейн Остин', authorEn: 'Jane Austen', sourceRu: '«Доводы рассудка», письмо капитана Уэнтворта', sourceEn: 'Persuasion, Captain Wentworth’s letter' },
  { id: 124, ru: 'Опыт — всего лишь имя, которое люди дают своим ошибкам.', en: 'Experience is merely the name people give to their mistakes.', authorRu: 'Оскар Уайльд', authorEn: 'Oscar Wilde', sourceRu: '«Портрет Дориана Грея», глава 4', sourceEn: 'The Picture of Dorian Gray, ch. 4' },
  { id: 125, ru: 'Надежда — это пернатое существо, что живёт в душе.', en: '“Hope” is the thing with feathers that perches in the soul.', authorRu: 'Эмили Дикинсон', authorEn: 'Emily Dickinson', sourceRu: 'Стихотворение 314', sourceEn: 'Poem 314' },
  { id: 126, ru: 'Хорошо сделанное лучше хорошо сказанного.', en: 'Well done is better than well said.', authorRu: 'Бенджамин Франклин', authorEn: 'Benjamin Franklin', sourceRu: '«Альманах простака Ричарда», 1737', sourceEn: 'Poor Richard’s Almanack, 1737' },
  { id: 127, ru: 'Потерянное время уже не найти.', en: 'Lost time is never found again.', authorRu: 'Бенджамин Франклин', authorEn: 'Benjamin Franklin', sourceRu: '«Альманах простака Ричарда», 1746', sourceEn: 'Poor Richard’s Almanack, 1746' },
  { id: 128, ru: 'Если нет борьбы, нет и прогресса.', en: 'If there is no struggle, there is no progress.', authorRu: 'Фредерик Дуглас', authorEn: 'Frederick Douglass', sourceRu: 'Речь в Канандаигуа, 3 августа 1857 года', sourceEn: 'Canandaigua speech, 3 Aug. 1857' },
  { id: 129, ru: 'Никто не может заставить тебя чувствовать себя неполноценным без твоего согласия.', en: 'No one can make you feel inferior without your consent.', authorRu: 'Элеонора Рузвельт', authorEn: 'Eleanor Roosevelt', sourceRu: '«Это моя история», 1937', sourceEn: 'This Is My Story, 1937' },
  { id: 130, ru: 'Единственное, чего нам следует бояться, — самого страха.', en: 'The only thing we have to fear is fear itself.', authorRu: 'Франклин Д. Рузвельт', authorEn: 'Franklin D. Roosevelt', sourceRu: 'Первая инаугурационная речь, 1933', sourceEn: 'First Inaugural Address, 1933' },
  { id: 131, ru: 'Воображение важнее знания: знание ограничено, воображение охватывает мир.', en: 'Imagination is more important than knowledge. Knowledge is limited; imagination encircles the world.', authorRu: 'Альберт Эйнштейн', authorEn: 'Albert Einstein', sourceRu: 'Интервью The Saturday Evening Post, 1929', sourceEn: 'The Saturday Evening Post interview, 1929' },
  { id: 132, ru: 'Меня могут изменить события, но я не позволю им сломить меня.', en: 'I can be changed by what happens to me, but I refuse to be reduced by it.', authorRu: 'Майя Энджелоу', authorEn: 'Maya Angelou', sourceRu: '«Письмо моей дочери», 2008', sourceEn: 'Letter to My Daughter, 2008' },
  { id: 133, ru: 'Меня учили, что путь прогресса не бывает ни быстрым, ни лёгким.', en: 'I was taught that the way of progress was neither swift nor easy.', authorRu: 'Мария Кюри', authorEn: 'Marie Curie', sourceRu: '«Пьер Кюри с автобиографическими заметками», 1923', sourceEn: 'Pierre Curie with Autobiographical Notes, 1923' },
  { id: 134, ru: 'Большие дела складываются из множества малых, собранных вместе.', en: 'Great things are done by a series of small things brought together.', authorRu: 'Винсент ван Гог', authorEn: 'Vincent van Gogh', sourceRu: 'Письмо брату Тео, 1882', sourceEn: 'Letter to his brother Theo, 1882' },
  { id: 135, ru: 'Знать недостаточно — нужно применять; желать недостаточно — нужно действовать.', en: 'Knowing is not enough; we must apply. Willing is not enough; we must do.', authorRu: 'Иоганн Вольфганг фон Гёте', authorEn: 'Johann Wolfgang von Goethe', sourceRu: '«Годы учения Вильгельма Мейстера», 1829', sourceEn: 'Wilhelm Meisters Wanderjahre, 1829' },
  { id: 136, ru: 'Ничего не бери на веру по виду; всё проверяй по свидетельствам.', en: 'Take nothing on its looks; take everything on evidence.', authorRu: 'Чарльз Диккенс', authorEn: 'Charles Dickens', sourceRu: '«Большие надежды», глава 40', sourceEn: 'Great Expectations, ch. 40' },
  { id: 137, ru: 'Берегись: я бесстрашна, а потому сильна.', en: 'Beware; for I am fearless, and therefore powerful.', authorRu: 'Мэри Шелли', authorEn: 'Mary Shelley', sourceRu: '«Франкенштейн», глава 20', sourceEn: 'Frankenstein, ch. 20' },
  { id: 138, ru: 'Как прекрасно: никому не нужно ждать ни минуты, чтобы начать делать мир лучше.', en: 'How wonderful it is that nobody need wait a single moment before starting to improve the world.', authorRu: 'Анна Франк', authorEn: 'Anne Frank', sourceRu: '«Дневник», 26 марта 1944 года', sourceEn: 'The Diary, 26 March 1944' },  { id: 139, ru: 'Мудро и медленно: спешащие часто спотыкаются.', en: 'Wisely and slow; they stumble that run fast.', authorRu: 'Уильям Шекспир', authorEn: 'William Shakespeare', sourceRu: '«Ромео и Джульетта», акт II, сцена 3', sourceEn: 'Romeo and Juliet, Act II, Scene 3' },
  { id: 140, ru: 'Мы созданы из той же ткани, что и сны.', en: 'We are such stuff as dreams are made on.', authorRu: 'Уильям Шекспир', authorEn: 'William Shakespeare', sourceRu: '«Буря», акт IV, сцена 1', sourceEn: 'The Tempest, Act IV, Scene 1' },
  { id: 141, ru: 'Виноваты не звёзды, дорогой Брут, а мы сами.', en: 'The fault, dear Brutus, is not in our stars, but in ourselves.', authorRu: 'Уильям Шекспир', authorEn: 'William Shakespeare', sourceRu: '«Юлий Цезарь», акт I, сцена 2', sourceEn: 'Julius Caesar, Act I, Scene 2' },
  { id: 142, ru: 'Путь истинной любви никогда не был гладким.', en: 'The course of true love never did run smooth.', authorRu: 'Уильям Шекспир', authorEn: 'William Shakespeare', sourceRu: '«Сон в летнюю ночь», акт I, сцена 1', sourceEn: 'A Midsummer Night’s Dream, Act I, Scene 1' },
  { id: 143, ru: 'Глупец считает себя мудрым, а мудрец знает, что он глупец.', en: 'The fool doth think he is wise, but the wise man knows himself to be a fool.', authorRu: 'Уильям Шекспир', authorEn: 'William Shakespeare', sourceRu: '«Как вам это понравится», акт V, сцена 1', sourceEn: 'As You Like It, Act V, Scene 1' },
  { id: 144, ru: 'Нет ничего ни доброго, ни дурного: таким его делает наше мышление.', en: 'There is nothing either good or bad, but thinking makes it so.', authorRu: 'Уильям Шекспир', authorEn: 'William Shakespeare', sourceRu: '«Гамлет», акт II, сцена 2', sourceEn: 'Hamlet, Act II, Scene 2' },
  { id: 145, ru: 'Из ничего ничего и не выйдет.', en: 'Nothing will come of nothing.', authorRu: 'Уильям Шекспир', authorEn: 'William Shakespeare', sourceRu: '«Король Лир», акт I, сцена 1', sourceEn: 'King Lear, Act I, Scene 1' },
  { id: 146, ru: 'Если музыка — пища любви, играй дальше.', en: 'If music be the food of love, play on.', authorRu: 'Уильям Шекспир', authorEn: 'William Shakespeare', sourceRu: '«Двенадцатая ночь», акт I, сцена 1', sourceEn: 'Twelfth Night, Act I, Scene 1' },
  { id: 147, ru: 'Я не боюсь бурь: я учусь управлять своим кораблём.', en: 'I’m not afraid of storms, for I’m learning how to sail my ship.', authorRu: 'Луиза Мэй Олкотт', authorEn: 'Louisa May Alcott', sourceRu: '«Маленькие женщины», глава 44', sourceEn: 'Little Women, ch. 44' },
  { id: 148, ru: 'Я хочу совершить что-нибудь прекрасное, прежде чем уйду в свой замок.', en: 'I want to do something splendid before I go into my castle.', authorRu: 'Луиза Мэй Олкотт', authorEn: 'Louisa May Alcott', sourceRu: '«Маленькие женщины», глава 13', sourceEn: 'Little Women, ch. 13' },
  { id: 149, ru: 'Я легко простила бы его гордость, если бы он не задел мою.', en: 'I could easily forgive his pride, if he had not mortified mine.', authorRu: 'Джейн Остин', authorEn: 'Jane Austen', sourceRu: '«Гордость и предубеждение», глава 5', sourceEn: 'Pride and Prejudice, ch. 5' },
  { id: 150, ru: 'Дружба — лучшее лекарство от боли безответной любви.', en: 'Friendship is certainly the finest balm for the pangs of disappointed love.', authorRu: 'Джейн Остин', authorEn: 'Jane Austen', sourceRu: '«Нортенгерское аббатство», глава 4', sourceEn: 'Northanger Abbey, ch. 4' },
  { id: 151, ru: 'Если бы я любила тебя меньше, я, возможно, могла бы говорить об этом больше.', en: 'If I loved you less, I might be able to talk about it more.', authorRu: 'Джейн Остин', authorEn: 'Jane Austen', sourceRu: '«Эмма», глава 49', sourceEn: 'Emma, ch. 49' },
  { id: 152, ru: 'Одна половина мира не понимает радостей другой.', en: 'One half of the world cannot understand the pleasures of the other.', authorRu: 'Джейн Остин', authorEn: 'Jane Austen', sourceRu: '«Эмма», глава 9', sourceEn: 'Emma, ch. 9' },
  { id: 153, ru: 'Счастье в браке — дело случая.', en: 'Happiness in marriage is entirely a matter of chance.', authorRu: 'Джейн Остин', authorEn: 'Jane Austen', sourceRu: '«Гордость и предубеждение», глава 6', sourceEn: 'Pride and Prejudice, ch. 6' },
  { id: 154, ru: 'Большой доход — лучший рецепт счастья из всех, что я слышала.', en: 'A large income is the best recipe for happiness I ever heard of.', authorRu: 'Джейн Остин', authorEn: 'Jane Austen', sourceRu: '«Мэнсфилд-парк», глава 22', sourceEn: 'Mansfield Park, ch. 22' },
  { id: 155, ru: 'Это было лучшее время, это было худшее время.', en: 'It was the best of times, it was the worst of times.', authorRu: 'Чарльз Диккенс', authorEn: 'Charles Dickens', sourceRu: '«Повесть о двух городах», книга I, глава 1', sourceEn: 'A Tale of Two Cities, Book I, ch. 1' },
  { id: 156, ru: 'Я буду чтить Рождество в сердце своём и постараюсь хранить его весь год.', en: 'I will honour Christmas in my heart, and try to keep it all the year.', authorRu: 'Чарльз Диккенс', authorEn: 'Charles Dickens', sourceRu: '«Рождественская песнь», часть IV', sourceEn: 'A Christmas Carol, Stave IV' },
  { id: 157, ru: 'Люди — вот моё дело. Общее благо — моё дело.', en: 'Mankind was my business. The common welfare was my business.', authorRu: 'Чарльз Диккенс', authorEn: 'Charles Dickens', sourceRu: '«Рождественская песнь», часть I', sourceEn: 'A Christmas Carol, Stave I' },
  { id: 158, ru: 'Я любил её вопреки разуму, обещаниям, покою, надежде и счастью.', en: 'I loved her against reason, against promise, against peace, against hope, against happiness.', authorRu: 'Чарльз Диккенс', authorEn: 'Charles Dickens', sourceRu: '«Большие надежды», глава 29', sourceEn: 'Great Expectations, ch. 29' },
  { id: 159, ru: 'Нам не нужно стыдиться слёз: они — дождь на ослепшей пыли земли.', en: 'We need never be ashamed of our tears, for they are rain upon the blinding dust of earth.', authorRu: 'Чарльз Диккенс', authorEn: 'Charles Dickens', sourceRu: '«Большие надежды», глава 19', sourceEn: 'Great Expectations, ch. 19' },
  { id: 160, ru: 'Я должен был стать твоим Адамом, но стал скорее падшим ангелом.', en: 'I ought to be thy Adam, but I am rather the fallen angel.', authorRu: 'Мэри Шелли', authorEn: 'Mary Shelley', sourceRu: '«Франкенштейн», глава 10', sourceEn: 'Frankenstein, ch. 10' },
  { id: 161, ru: 'Я был добр и благороден; страдание превратило меня в чудовище.', en: 'I was benevolent and good; misery made me a fiend.', authorRu: 'Мэри Шелли', authorEn: 'Mary Shelley', sourceRu: '«Франкенштейн», глава 10', sourceEn: 'Frankenstein, ch. 10' },
  { id: 162, ru: 'Нет ничего мучительнее для ума, чем большая и внезапная перемена.', en: 'Nothing is so painful to the human mind as a great and sudden change.', authorRu: 'Мэри Шелли', authorEn: 'Mary Shelley', sourceRu: '«Франкенштейн», глава 23', sourceEn: 'Frankenstein, ch. 23' },
  { id: 163, ru: 'На карте этого нет: настоящие места не нанесены на карту.', en: 'It is not down in any map; true places never are.', authorRu: 'Герман Мелвилл', authorEn: 'Herman Melville', sourceRu: '«Моби Дик», глава 12', sourceEn: 'Moby-Dick, ch. 12' },
  { id: 164, ru: 'Не знаю, что ждёт впереди; но что бы ни случилось, я встречу это со смехом.', en: 'I know not all that may be coming, but be it what it will, I’ll go to it laughing.', authorRu: 'Герман Мелвилл', authorEn: 'Herman Melville', sourceRu: '«Моби Дик», глава 39', sourceEn: 'Moby-Dick, ch. 39' },
  { id: 165, ru: 'И мы плывём дальше, лодки против течения, вновь и вновь уносимые в прошлое.', en: 'So we beat on, boats against the current, borne back ceaselessly into the past.', authorRu: 'Фрэнсис Скотт Фицджеральд', authorEn: 'F. Scott Fitzgerald', sourceRu: '«Великий Гэтсби», глава 9', sourceEn: 'The Great Gatsby, ch. 9' },
  { id: 166, ru: '«Нельзя повторить прошлое?» — «Почему же? Конечно, можно!»', en: '“Can’t repeat the past?” “Why of course you can!”', authorRu: 'Фрэнсис Скотт Фицджеральд', authorEn: 'F. Scott Fitzgerald', sourceRu: '«Великий Гэтсби», глава 6', sourceEn: 'The Great Gatsby, ch. 6' },
  { id: 167, ru: 'Осенью жизнь начинается заново, когда воздух становится свежим.', en: 'Life starts all over again when it gets crisp in the fall.', authorRu: 'Фрэнсис Скотт Фицджеральд', authorEn: 'F. Scott Fitzgerald', sourceRu: '«Великий Гэтсби», глава 7', sourceEn: 'The Great Gatsby, ch. 7' },
  { id: 168, ru: 'Я не птица, и никакая сеть меня не удержит: я свободный человек с независимой волей.', en: 'I am no bird; and no net ensnares me; I am a free human being with an independent will.', authorRu: 'Шарлотта Бронте', authorEn: 'Charlotte Brontë', sourceRu: '«Джейн Эйр», глава 23', sourceEn: 'Jane Eyre, ch. 23' },
  { id: 169, ru: 'Читатель, я вышла за него замуж.', en: 'Reader, I married him.', authorRu: 'Шарлотта Бронте', authorEn: 'Charlotte Brontë', sourceRu: '«Джейн Эйр», глава 38', sourceEn: 'Jane Eyre, ch. 38' },
  { id: 170, ru: 'Чем одинокее я, тем больше обязана уважать себя.', en: 'The more solitary, the more friendless, the more unsustained I am, the more I will respect myself.', authorRu: 'Шарлотта Бронте', authorEn: 'Charlotte Brontë', sourceRu: '«Джейн Эйр», глава 27', sourceEn: 'Jane Eyre, ch. 27' },
  { id: 171, ru: 'Кто я? Вот великая загадка!', en: 'Who in the world am I? Ah, that’s the great puzzle!', authorRu: 'Льюис Кэрролл', authorEn: 'Lewis Carroll', sourceRu: '«Алиса в Стране чудес», глава 2', sourceEn: 'Alice’s Adventures in Wonderland, ch. 2' },
  { id: 172, ru: 'Всё страньше и страньше!', en: 'Curiouser and curiouser!', authorRu: 'Льюис Кэрролл', authorEn: 'Lewis Carroll', sourceRu: '«Алиса в Стране чудес», глава 2', sourceEn: 'Alice’s Adventures in Wonderland, ch. 2' },
  { id: 173, ru: 'Иди дальше, пока не дойдёшь до конца; а там остановись.', en: 'And go on till you come to the end: then stop.', authorRu: 'Льюис Кэрролл', authorEn: 'Lewis Carroll', sourceRu: '«Алиса в Стране чудес», глава 12', sourceEn: 'Alice’s Adventures in Wonderland, ch. 12' },
  { id: 174, ru: 'Из чего бы ни были созданы наши души, его душа и моя — из одного.', en: 'Whatever our souls are made of, his and mine are the same.', authorRu: 'Эмили Бронте', authorEn: 'Emily Brontë', sourceRu: '«Грозовой перевал», глава 9', sourceEn: 'Wuthering Heights, ch. 9' },
  { id: 175, ru: 'Я хочу снова стать дикой и свободной девочкой — и смеяться над обидами, а не мучиться ими.', en: 'I wish I were a girl again, half-savage and hardy, and free; laughing at injuries, not maddening under them.', authorRu: 'Эмили Бронте', authorEn: 'Emily Brontë', sourceRu: '«Грозовой перевал», глава 12', sourceEn: 'Wuthering Heights, ch. 12' },
  { id: 176, ru: 'Я велик, я вмещаю в себе множество.', en: 'I am large, I contain multitudes.', authorRu: 'Уолт Уитмен', authorEn: 'Walt Whitman', sourceRu: '«Листья травы», «Песня о себе», раздел 51', sourceEn: 'Leaves of Grass, “Song of Myself”, section 51' },
  { id: 177, ru: 'Я себе противоречу? Что ж, я себе противоречу.', en: 'Do I contradict myself? Very well then I contradict myself.', authorRu: 'Уолт Уитмен', authorEn: 'Walt Whitman', sourceRu: '«Листья травы», «Песня о себе», раздел 51', sourceEn: 'Leaves of Grass, “Song of Myself”, section 51' },
  { id: 178, ru: 'Я существую таким, какой я есть, — и этого достаточно.', en: 'I exist as I am, that is enough.', authorRu: 'Уолт Уитмен', authorEn: 'Walt Whitman', sourceRu: '«Листья травы», «Песня о себе», раздел 20', sourceEn: 'Leaves of Grass, “Song of Myself”, section 20' },
  { id: 179, ru: 'Мы все в сточной канаве, но некоторые смотрят на звёзды.', en: 'We are all in the gutter, but some of us are looking at the stars.', authorRu: 'Оскар Уайльд', authorEn: 'Oscar Wilde', sourceRu: '«Веер леди Уиндермир», акт III', sourceEn: 'Lady Windermere’s Fan, Act III' },
  { id: 180, ru: 'Единственный способ избавиться от искушения — поддаться ему.', en: 'The only way to get rid of temptation is to yield to it.', authorRu: 'Оскар Уайльд', authorEn: 'Oscar Wilde', sourceRu: '«Портрет Дориана Грея», глава 2', sourceEn: 'The Picture of Dorian Gray, ch. 2' },
  { id: 181, ru: 'Циник знает цену всему, но не знает ценности ничего.', en: 'A cynic is a man who knows the price of everything and the value of nothing.', authorRu: 'Оскар Уайльд', authorEn: 'Oscar Wilde', sourceRu: '«Веер леди Уиндермир», акт III', sourceEn: 'Lady Windermere’s Fan, Act III' },
  { id: 182, ru: 'Вечность складывается из мгновений.', en: 'Forever is composed of Nows.', authorRu: 'Эмили Дикинсон', authorEn: 'Emily Dickinson', sourceRu: 'Стихотворение 690', sourceEn: 'Poem 690' },
  { id: 183, ru: 'Я живу в Возможности — доме прекраснее Прозы.', en: 'I dwell in Possibility — a fairer House than Prose.', authorRu: 'Эмили Дикинсон', authorEn: 'Emily Dickinson', sourceRu: 'Стихотворение 657', sourceEn: 'Poem 657' },
  { id: 184, ru: 'У женщины должны быть деньги и своя комната, если она хочет писать прозу.', en: 'A woman must have money and a room of her own if she is to write fiction.', authorRu: 'Вирджиния Вулф', authorEn: 'Virginia Woolf', sourceRu: '«Своя комната», глава 1', sourceEn: 'A Room of One’s Own, ch. 1' },
  { id: 186, ru: 'Драгоценный камень не отполировать без трения, а человека — без испытаний.', en: 'A gem cannot be polished without friction, nor a person perfected without trials.', authorRu: 'Китайская пословица', authorEn: 'Chinese proverb', sourceRu: 'Традиционная пословица; автор неизвестен', sourceEn: 'Traditional proverb; author unknown' },
  { id: 187, ru: 'Когда пьёшь воду, помни об источнике.', en: 'When you drink the water, remember the source.', authorRu: 'Китайская пословица', authorEn: 'Chinese proverb', sourceRu: 'Традиционная пословица; автор неизвестен', sourceEn: 'Traditional proverb; author unknown' },
];

export const FORTUNE_QUOTES = [...LEGACY_FORTUNE_QUOTES, ...AUTHORED_FORTUNE_QUOTES];

export const SEASONAL_RU = {
  bannerAskDed: '🔮 Спросить у Деда про странный артефакт',
  bannerAskSub: 'Выбито с монстра в рейде — Дед точно знает, что это!',
  bannerPending: '🎄 Дед и пилоты готовят сюрприз в ангаре…',
  bannerPendingSub: 'Сходи в рейд или зайди в Гараж чуть позже!',
  bannerTreeTitle: '🎄 Ёлка в ангаре',
  bannerTreeSub: '{count}/20 игрушек · Задания недели и следы',
  bannerCookieHint: '🥠 +{n} печ.',
  askModalTitle: 'Странный артефакт',
  askModalSpeaker: 'Дед · Старший механик',
  askModalLines: [
    '— Хм? А ну-ка дай поближе… круглая, блестит, внутри искра бегает…',
    '*(Дед звонко хлопает себя по лбу)*',
    '— Тьфу ты, старый пень! Совсем с этими порталами из головы вылетело — **Новый год же на носу!** Даже монстры в разломе ёлочные игрушки берегут, а у нас в ангаре одни провода да сырость!',
    '— Вот что, командир: оставь этот шар мне. При следующем заходе в Гараж — **организую сюрприз!** Пилотов и механиков уже поднимаю по тревоге. А ты пока тащи из разных локаций новые игрушки — вешать будем всем ангаром, и в долгу не останемся!',
  ],
  askModalBtn: 'Договорились, Дед!',
  surpriseTitle: '🎄 Сюрприз в ангаре!',
  surpriseBody: '— Ну как тебе, командир?! Еле протащили эту красавицу через западный шлюз и поставили прямо между мостиками! Твою первую игрушку мы с пилотами уже повесили. Тащи новые из Кузни, Разлома, Леса и Храма — за неделю нарядим ангар и откроем все 6 магических следов от пальца!',
  surpriseBtnOpen: 'Посмотреть ёлку!',
  surpriseBtnLater: 'Отлично!',
  modalTitle: 'Ёлка в ангаре',
  tabTree: '🎄 Ёлка',
  tabQuests: '📋 Задания (7 дн.)',
  tabFortunes: '🥠 Печеньки',
  treeIntro: 'Выбивай игрушки с особых врагов и боссов в 4 локациях — Дед с пилотами сами развешивают их на ветках. Нажми на любую игрушку, чтобы рассмотреть поближе!',
  treeCount: 'Украшений на ёлке: {count} / 20',
  treeStarReady: '⭐ Магитех-Звезда сияет на макушке!',
  treeStarLocked: '⭐ Звезда зажжётся после 7-го дня или 20 игрушек',
  treeTapHint: 'Нажми на игрушку на ёлке, чтобы узнать её историю',
  treePilotNote: 'Повесили Дед и {pilot} · Локация: {region}',
  treeGarageToggle: '🎄 Ёлка в ангаре',
  retireButton: 'Можно и убрать ёлочку',
  retireTitle: 'Убрать ёлку до следующего года?',
  retireIntro: 'Ёлка, задания, огни и украшения уйдут в архив до следующего декабря. Останется один сувенир на выбор — остальные следы пальца будут закрыты («архив · только просмотр»). Печеньки судьбы останутся и продолжат работать.',
  retireSouvenirLabel: 'Один сувенир на память:',
  retireSouvenirBadge: 'Значок Топа 🎄 Ель',
  retireSouvenirNone: 'Открытых следов и значка «Ель» пока нет — сувенира не будет, но ёлку всё равно можно убрать.',
  retireConfirm: 'Убрать ёлочку',
  retireCancel: 'Оставить ёлку',
  retireDone: 'Ёлочка убрана до следующего декабря. Сувенир ждёт в гардеробе.',
  cookieBannerTitle: 'Печеньки судьбы',
  cookieBannerSub: 'Припасено: {n}',
  toastFortuneTile: '🍪 На доске появилась печенька судьбы!',
  treeRegionsTitle: 'Коллекция по локациям',
  regionNames: { fire: '🔥 Кузня', air: '💨 Разлом', earth: '🌿 Лес', water: '💧 Храм' },
  questsIntro: 'Недельная программа праздника: каждый день открывается новое задание (пропущенные не сгорают). Выполняй задания или просто украшай ёлку — откроешь все 6 следов от пальца!',
  questDayLabel: 'День {day}',
  questLockedIn: 'Откроется через {hours} ч.',
  questClaim: 'Забрать награду',
  questClaimed: 'Получено ✓',
  questEquipTrail: 'Надеть след',
  questMilestonesTitle: 'Вехи украшения ёлки (запасной путь к следам)',
  questMilestoneText: '{count} игрушек',
  dayTitles: {
    1: 'Первые огоньки',
    2: 'Экспедиция по разлому',
    3: 'Охота за декором',
    4: 'Заряд для гирлянды',
    5: 'Все стихии в деле',
    6: 'Почти наряжена',
    7: 'Звезда ангара',
  },
  dayDescs: {
    1: 'Собери 2 игрушки на ёлке (любая локация)',
    2: 'Добудь игрушки минимум из 2 разных локаций',
    3: 'Уничтожь 3 особых врагов или боссов во время ивента',
    4: 'Собери в бою цепочку от 8 плиток — заряди гирлянду!',
    5: 'Добудь игрушки минимум из 3 разных локаций',
    6: 'Укрась ёлку 12 игрушками',
    7: 'Укрась ёлку 16 игрушками или собери все 4 локации',
  },
  rewardTrailLabel: 'След: {name}',
  rewardBonusOrnaments: '+{n} игруш.',
  rewardStarLabel: '⭐ Звезда на ёлку',
  toastArtifact: '🔮 Странный артефакт ({name})! Спроси у Деда в Гараже',
  toastOrnament: '🎄 Игрушка для ёлки: {name}! ({count}/20)',
  toastFortune: '🥠 Найдена рунная печенька судьбы!',
  toastBoardArtifactDrop: '🔮 На поле выпал странный артефакт! Тапни, чтобы подобрать',
  toastBoardOrnamentDrop: '🎄 На поле выпала игрушка ({name})! Тапни, чтобы забрать',
  toastBoardHatDrop: '🎅 На поле шапочка для {pilot}! Тапни, чтобы забрать',
  toastBoardGarlandDrop: '✨ На поле гирлянда для «{mech}»! Тапни, чтобы забрать',
  toastOrnamentOwned: '🎄 Эта игрушка уже на ёлке.',
  toastFestiveGearOwned: '✨ Этот наряд уже в коллекции.',
  toastFestiveGearUnavailable: '🎄 Сначала собери все игрушки и открой этого меха.',
  toastGarlandLit: '✨ Зажжена гирлянда ангара: «{zone}» ({lit}/{total})!',
  garlandSummary: '✨ Гирлянды ангара: {lit} / {total}',
  garlandSummaryAll: '✨ Весь ангар сияет! ({lit} / {total})',
  garlandSectionTitle: '✨ Освещение ангара (прогрессивное зажигание)',
  garlandSectionHint: 'Гирлянды по всему ангару зажигаются лампа за лампой по мере прогресса — без ожидания дней!',
  garlandStateLit: 'Зажжена ✨',
  garlandStatePartial: 'Зажигается {pct}%',
  garlandStateIdle: 'Ждёт заряда',
  garlandTitles: {
    tree_spiral: 'Спираль ёлки',
    lower_catwalks: 'Нижние мостики',
    upper_balconies: 'Верхние балконы',
    pillars_conduits: 'Колонны и трубы',
    upper_cables: 'Подвесные тросы',
    grand_arch: 'Главный свод ангара',
  },
  garlandDescs: {
    tree_spiral: 'Собери в бою цепочку от 6 плиток — усилишь огни на ёлке',
    lower_catwalks: 'Собери цепочку от 8 плиток — зажжёшь нижние мостики и основание',
    upper_balconies: 'Собери 10 цепочек от 5+ плиток — зажжёшь верхние балконы',
    pillars_conduits: 'Очисти 120 плиток в цепочках — зажжёшь колонны и трубы по бокам',
    upper_cables: 'Собери цепочку от 10 плиток — зажжёшь подвесные тросы под сводом',
    grand_arch: 'Собери цепочку от 12 плиток или срази 8 особых врагов — зажжёшь весь свод!',
  },
  newYearMusicLabel: 'Мелодия «Колокольчики»',
  newYearMusicHint: 'Новогодняя тема',
  newYearMusicBannerOn: '🔔 Вкл',
  newYearMusicBannerOff: '🔔',
  newYearMusicBannerAria: 'Включить или выключить новогоднюю музыку с колокольчиками',
  newYearMusicToastOn: '🔔 Включена новогодняя музыка с колокольчиками!',
  newYearMusicToastOff: '🎵 Возвращена стандартная музыка RAID',
  fortunesIntro: 'Рунные печеньки судьбы открываются, когда все игрушки события собраны или между сезонами. В каждой — новый афоризм с автором и источником; уже открытые больше не повторяются.',
  fortunesCount: 'Нераскрытых печенек: {n} · Открыто цитат: {opened}/{total}',
  fortunesCrackBtn: '🥠 Разломить печеньку ({n})',
  fortunesEmptyBtn: 'Выбей печеньку с особого врага в бою',
  fortunesComplete: 'Все афоризмы найдены — повторов не будет!',
  fortunesFavOnly: '★ Избранное ({n})',
  fortunesAll: 'Все открытые ({n})',
  fortunesNoneYet: 'Пока ни одной печеньки не открыто. Срази особого врага в бою — и загляни сюда!',
  festiveTitle: '🎅 Новогодние наряды ангара',
  festiveSub: 'После 20/20 игрушек с особых врагов и боссов на поле выпадают шапочки пилотам и гирлянды для открытых мехов. Тапни, чтобы забрать!',
  festiveToggle: '🎅 Шапочки пилотов и гирлянды мехов',
  festiveCount: 'Шапочки: {hats}/{total} · Гирлянды: {garlands}/{total}',
  festiveAllDone: '✨ Все открытые мехи наряжены!',
  festiveHatLabel: '🎅 Шапочка Деда Мороза',
  festiveGarlandLabel: '✨ Гирлянда на карточку',
  festiveQuoteHint: 'Нажми на пилота с нарядом, чтобы прочитать его реакцию.',
  toastPilotHat: '🎅 Шапочка для {pilot}! «{quote}»',
  toastMechGarland: '✨ Гирлянда на «{mech}»! {pilot}: «{quote}»',
  ornaments: {
    fire_orb: 'Янтарный шар',
    fire_lantern: 'Фонарь кузнеца',
    fire_ember: 'Рунный уголёк',
    fire_anvil: 'Мини-наковальня',
    fire_heart: 'Сердце дракона',
    air_crystal: 'Грозовой кристалл',
    air_icicle: 'Серебряная сосулька',
    air_chime: 'Ветряной колокольчик',
    air_spark: 'Молния в колбе',
    air_feather: 'Перо грифона',
    earth_cone: 'Изумрудная шишка',
    earth_lantern: 'Лесной фонарик',
    earth_acorn: 'Золотой жёлудь',
    earth_leaf: 'Кристальный листок',
    earth_owl: 'Снежный филин',
    water_pearl: 'Сапфировая жемчужина',
    water_star: 'Ледяная звезда',
    water_coral: 'Коралловый шар',
    water_shell: 'Рунная раковина',
    water_angler: 'Фонарь удильщика',
  },
};

export const SEASONAL_EN = {
  bannerAskDed: '🔮 Ask Old Man about the strange artifact',
  bannerAskSub: 'Dropped by a raid monster — Old Man will know what it is!',
  bannerPending: '🎄 Old Man & the pilots are preparing a surprise…',
  bannerPendingSub: 'Run a raid or return to the Hangar next time!',
  bannerTreeTitle: '🎄 Hangar Tree',
  bannerTreeSub: '{count}/20 ornaments · 7-day quests & trails',
  bannerCookieHint: '🥠 +{n}',
  askModalTitle: 'Strange Artifact',
  askModalSpeaker: 'Old Man · Chief Mechanic',
  askModalLines: [
    '— Huh? Let me see that… shiny glass orb, sparks dancing inside…',
    '*(Old Man slaps his own forehead)*',
    '— Blast my rusty memory! With all these portals I completely forgot — **New Year is right around the corner!** Even rift monsters are hoarding ornaments while our hangar has nothing but cables and damp steel!',
    '— Tell you what, Commander: leave this ornament with me. **Next time you walk into the Hangar, I’ll have a surprise ready!** I’m already rallying the pilots. Bring more ornaments from every region — we’ll hang them together and reward you properly!',
  ],
  askModalBtn: 'Deal, Old Man!',
  surpriseTitle: '🎄 Hangar Surprise!',
  surpriseBody: '— Well, what do you think, Commander?! Barely squeezed this giant pine through the west airlock right between the catwalks! The pilots and I already hung your first ornament. Bring more from Forge, Rift, Forest, and Temple to decorate it all week and unlock all 6 finger trails!',
  surpriseBtnOpen: 'Inspect the Tree!',
  surpriseBtnLater: 'Awesome!',
  modalTitle: 'Hangar Tree',
  tabTree: '🎄 Tree',
  tabQuests: '📋 Quests (7d)',
  tabFortunes: '🥠 Cookies',
  treeIntro: 'Loot ornaments from special enemies and bosses across all 4 regions — Old Man and the pilots hang them automatically. Tap any ornament on the tree to inspect it!',
  treeCount: 'Ornaments hung: {count} / 20',
  treeStarReady: '⭐ The Magitech Star shines atop the tree!',
  treeStarLocked: '⭐ Star lights up on Day 7 or at 20 ornaments',
  treeTapHint: 'Tap an ornament on the tree to inspect who hung it',
  treePilotNote: 'Hung by Old Man & {pilot} · Region: {region}',
  treeGarageToggle: '🎄 Hangar tree',
  retireButton: 'Put the tree away',
  retireTitle: 'Put the tree away until next year?',
  retireIntro: 'The tree, its quests, lights and ornaments will rest in the archive until next December. One souvenir stays with you — the other combat trails will be locked (archive · view only). Fortune cookies stay and keep working.',
  retireSouvenirLabel: 'One souvenir to keep:',
  retireSouvenirBadge: 'Top Badge 🎄 Fir',
  retireSouvenirNone: 'No unlocked trails and no Fir Badge yet — no souvenir, but you can still put the tree away.',
  retireConfirm: 'Put the tree away',
  retireCancel: 'Keep the tree',
  retireDone: 'Tree is put away until next December. Your souvenir awaits in the wardrobe.',
  cookieBannerTitle: 'Fortune Cookies',
  cookieBannerSub: 'Ready to crack: {n}',
  toastFortuneTile: '🍪 A fortune cookie landed on the board!',
  treeRegionsTitle: 'Collection by Region',
  regionNames: { fire: '🔥 Forge', air: '💨 Rift', earth: '🌿 Forest', water: '💧 Temple' },
  questsIntro: '7-day holiday program: a fresh quest unlocks every day (missed days never expire). Complete quests or keep decorating to unlock all 6 combat finger trails!',
  questDayLabel: 'Day {day}',
  questLockedIn: 'Unlocks in {hours}h',
  questClaim: 'Claim Reward',
  questClaimed: 'Claimed ✓',
  questEquipTrail: 'Equip Trail',
  questMilestonesTitle: 'Tree Milestones (alternate trail unlock)',
  questMilestoneText: '{count} ornaments',
  dayTitles: {
    1: 'First Lights',
    2: 'Rift Expedition',
    3: 'Ornament Hunt',
    4: 'Charge the Garland',
    5: 'Elements United',
    6: 'Almost Ready',
    7: 'Star of the Hangar',
  },
  dayDescs: {
    1: 'Collect 2 ornaments on the tree (any region)',
    2: 'Loot ornaments from at least 2 different regions',
    3: 'Defeat 3 special enemies or bosses during the event',
    4: 'Link an 8+ tile chain in combat to supercharge the garland',
    5: 'Loot ornaments from at least 3 different regions',
    6: 'Decorate the tree with 12 ornaments',
    7: 'Decorate with 16 ornaments or collect from all 4 regions',
  },
  rewardTrailLabel: 'Trail: {name}',
  rewardBonusOrnaments: '+{n} orn.',
  rewardStarLabel: '⭐ Tree Star',
  toastArtifact: '🔮 Strange artifact ({name})! Ask Old Man in the Hangar',
  toastOrnament: '🎄 Tree ornament found: {name}! ({count}/20)',
  toastFortune: '🥠 Found a Rune Fortune Cookie!',
  toastBoardArtifactDrop: '🔮 A strange artifact dropped on the board! Tap to collect',
  toastBoardOrnamentDrop: '🎄 A tree ornament ({name}) dropped on the board! Tap to collect',
  toastBoardHatDrop: '🎅 A hat for {pilot} dropped on the board! Tap to collect',
  toastBoardGarlandDrop: '✨ A garland for {mech} dropped on the board! Tap to collect',
  toastOrnamentOwned: '🎄 This ornament is already on the tree.',
  toastFestiveGearOwned: '✨ This festive item is already in your collection.',
  toastFestiveGearUnavailable: '🎄 First collect all ornaments and unlock this mech.',
  toastGarlandLit: '✨ Hangar garland lit: {zone} ({lit}/{total})!',
  garlandSummary: '✨ Hangar garlands: {lit} / {total}',
  garlandSummaryAll: '✨ Entire hangar illuminated! ({lit} / {total})',
  garlandSectionTitle: '✨ Hangar Illumination (progressive lighting)',
  garlandSectionHint: 'Garlands across the entire hangar light up bulb by bulb as you progress — no day lock!',
  garlandStateLit: 'Lit ✨',
  garlandStatePartial: 'Lighting {pct}%',
  garlandStateIdle: 'Awaiting charge',
  garlandTitles: {
    tree_spiral: 'Tree Spiral',
    lower_catwalks: 'Lower Catwalks',
    upper_balconies: 'Upper Balconies',
    pillars_conduits: 'Pillars & Conduits',
    upper_cables: 'Overhead Cables',
    grand_arch: 'Grand Hangar Arch',
  },
  garlandDescs: {
    tree_spiral: 'Link a 6+ tile chain in combat to supercharge the pine spiral',
    lower_catwalks: 'Link an 8+ tile chain to light up the lower catwalks and tree base',
    upper_balconies: 'Link 10 chains of 5+ tiles to illuminate the upper balconies',
    pillars_conduits: 'Clear 120 tiles in chains to light the side pillars and conduits',
    upper_cables: 'Link a 10+ tile chain to ignite the overhead arch cables',
    grand_arch: 'Link a 12+ tile chain or defeat 8 special enemies to light the grand arch!',
  },
  newYearMusicLabel: 'Bells melody',
  newYearMusicHint: 'New Year theme',
  newYearMusicBannerOn: '🔔 On',
  newYearMusicBannerOff: '🔔',
  newYearMusicBannerAria: 'Toggle New Year bells soundtrack',
  newYearMusicToastOn: '🔔 New Year bells soundtrack enabled!',
  newYearMusicToastOff: '🎵 Switched back to the standard RAID soundtrack',
  fortunesIntro: 'Rune Fortune Cookies unlock once every event ornament is collected or between seasons. Each brings a new, sourced aphorism; opened ones never repeat.',
  fortunesCount: 'Unopened cookies: {n} · Discovered: {opened}/{total}',
  fortunesCrackBtn: '🥠 Crack a Cookie ({n})',
  fortunesEmptyBtn: 'Defeat special enemies in combat for cookies',
  fortunesComplete: 'Every aphorism found — no repeats!',
  fortunesFavOnly: '★ Favorites ({n})',
  fortunesAll: 'All Opened ({n})',
  fortunesNoneYet: 'No cookies cracked yet. Take down a special enemy in combat and check back here!',
  festiveTitle: '🎅 Hangar Holiday Dress-Up',
  festiveSub: 'After 20/20 ornaments, special enemies and bosses drop pilot hats and garlands for unlocked mechs onto the board. Tap to collect!',
  festiveToggle: '🎅 Pilot Santa hats & mech garlands',
  festiveCount: 'Hats: {hats}/{total} · Garlands: {garlands}/{total}',
  festiveAllDone: '✨ Every unlocked mech is dressed up!',
  festiveHatLabel: '🎅 Santa Hat',
  festiveGarlandLabel: '✨ Mech Card Garland',
  festiveQuoteHint: 'Tap any dressed pilot below to read their reaction.',
  toastPilotHat: '🎅 Santa hat for {pilot}! “{quote}”',
  toastMechGarland: '✨ Garland for {mech}! {pilot}: “{quote}”',
  ornaments: {
    fire_orb: 'Amber Bauble',
    fire_lantern: 'Smith’s Lantern',
    fire_ember: 'Rune Ember',
    fire_anvil: 'Mini Anvil',
    fire_heart: 'Dragon Heart',
    air_crystal: 'Storm Crystal',
    air_icicle: 'Silver Icicle',
    air_chime: 'Wind Chime',
    air_spark: 'Bottled Bolt',
    air_feather: 'Griffin Feather',
    earth_cone: 'Emerald Pinecone',
    earth_lantern: 'Forest Lantern',
    earth_acorn: 'Golden Acorn',
    earth_leaf: 'Crystal Leaf',
    earth_owl: 'Snow Owl',
    water_pearl: 'Sapphire Pearl',
    water_star: 'Frost Star',
    water_coral: 'Coral Bauble',
    water_shell: 'Rune Shell',
    water_angler: 'Angler Lantern',
  },
};

function sDict() {
  return isEn() ? SEASONAL_EN : SEASONAL_RU;
}
function fmt(str, vars = {}) {
  return String(str || '').replace(/\{(\w+)\}/g, (_, k) => (vars[k] !== undefined ? String(vars[k]) : ''));
}
function esc(s) {
  return String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function trailLabel(trailId) {
  const tr = COSMETIC_TRAILS[trailId];
  if (!tr) return trailId;
  const enNames = {
    trail_sparkler: 'Sparkler',
    trail_neon_blade: 'Neon Blade',
    trail_frost_mist: 'Frost Trail',
    trail_ember_comet: 'Ember Comet',
    trail_stardust: 'Stardust',
    trail_firework: 'Firework',
  };
  const ruNames = {
    trail_sparkler: 'Бенгальский огонёк',
    trail_neon_blade: 'Неоновый клинок',
    trail_frost_mist: 'Морозный шлейф',
    trail_ember_comet: 'Огненная комета',
    trail_stardust: 'Звёздная пыль',
    trail_firework: 'Фейерверк',
  };
  return `${tr.glyph} ${(isEn() ? enNames[trailId] : ruNames[trailId]) || trailId}`;
}

function defaultEventEntry() {
  return {
    stage: 'none', // none -> artifact_found -> surprise_pending -> active
    firstArtifact: '',
    startedAt: 0,
    items: [],
    dupes: 0,
    stats: { specialsKilled: 0, maxChain: 0, chains5Plus: 0, tilesCleared: 0, regionsVisited: [] },
    claimedDays: [],
    claimedMilestones: [],
    starLit: false,
    surpriseShown: false,
    keepInGarage: true,
    pilotHats: [],
    mechGarlands: [],
    showFestiveGear: true,
  };
}

export function defaultSeasonalState() {
  return {
    events: { [activeTreeSeasonId()]: defaultEventEntry() },
    fortunes: { unopened: 0, openedIds: [], favorites: [] },
  };
}

export function sanitizeSeasonalState(raw) {
  const base = defaultSeasonalState();
  if (!raw || typeof raw !== 'object') return base;
  const rawEvents = raw.events && typeof raw.events === 'object' ? raw.events : {};
  for (const [ek, ev] of Object.entries(rawEvents)) {
    if (!ek || !ev || typeof ev !== 'object') continue;
    const stage = Object.hasOwn(SEASON_STAGE_ORDER, ev.stage) ? ev.stage : 'none';
    const items = Array.isArray(ev.items)
      ? [...new Set(ev.items.filter(id => typeof id === 'string' && TREE_ORNAMENT_BY_ID[id]))]
      : [];
    const st = ev.stats && typeof ev.stats === 'object' ? ev.stats : {};
    const regionsVisited = Array.isArray(st.regionsVisited)
      ? [...new Set(st.regionsVisited.filter(r => ['fire', 'air', 'earth', 'water'].includes(r)))]
      : [];
    const pilotHats = Array.isArray(ev.pilotHats)
      ? [...new Set(ev.pilotHats.filter(id => typeof id === 'string' && VALID_CLASS_IDS.has(id)))]
      : [];
    const mechGarlands = Array.isArray(ev.mechGarlands)
      ? [...new Set(ev.mechGarlands.filter(id => typeof id === 'string' && VALID_CLASS_IDS.has(id)))]
      : [];
    base.events[ek] = {
      stage,
      firstArtifact: typeof ev.firstArtifact === 'string' && TREE_ORNAMENT_BY_ID[ev.firstArtifact] ? ev.firstArtifact : '',
      startedAt: Number.isFinite(Number(ev.startedAt)) && Number(ev.startedAt) > 0 ? Math.floor(Number(ev.startedAt)) : 0,
      items,
      dupes: Math.max(0, Math.floor(Number(ev.dupes) || 0)),
      stats: {
        specialsKilled: Math.max(0, Math.floor(Number(st.specialsKilled) || 0)),
        maxChain: Math.max(0, Math.floor(Number(st.maxChain) || 0)),
        chains5Plus: Math.max(0, Math.floor(Number(st.chains5Plus) || 0)),
        tilesCleared: Math.max(0, Math.floor(Number(st.tilesCleared) || 0)),
        regionsVisited,
      },
      claimedDays: Array.isArray(ev.claimedDays)
        ? [...new Set(ev.claimedDays.map(n => Math.floor(Number(n))).filter(n => n >= 1 && n <= 7))].sort((a, b) => a - b)
        : [],
      claimedMilestones: Array.isArray(ev.claimedMilestones)
        ? [...new Set(ev.claimedMilestones.map(n => Math.floor(Number(n))).filter(n => n >= 1 && n <= 30))].sort((a, b) => a - b)
        : [],
      starLit: Boolean(ev.starLit),
      surpriseShown: Boolean(ev.surpriseShown),
      keepInGarage: ev.keepInGarage !== false,
      pilotHats,
      mechGarlands,
      showFestiveGear: ev.showFestiveGear !== false,
    };
  }
  const treeRetire = sanitizeTreeRetire(raw.treeRetire);
  if (treeRetire) base.treeRetire = treeRetire;

  const rf = raw.fortunes && typeof raw.fortunes === 'object' ? raw.fortunes : {};
  const validFortuneIds = new Set(FORTUNE_QUOTES.map(q => q.id));
  const openedIds = Array.isArray(rf.openedIds)
    ? [...new Set(rf.openedIds.map(n => Math.floor(Number(n))).filter(n => validFortuneIds.has(n)))]
    : [];
  const openedSet = new Set(openedIds);
  const favorites = Array.isArray(rf.favorites)
    ? [...new Set(rf.favorites.map(n => Math.floor(Number(n))).filter(n => openedSet.has(n)))]
    : [];
  base.fortunes = {
    unopened: Math.max(0, Math.min(500, Math.floor(Number(rf.unopened) || 0))),
    openedIds,
    favorites,
  };
  return base;
}

export function readSeasonalState() {
  try {
    const raw = profileStorage.getItem(SEASONAL_STORAGE_KEY);
    return raw ? sanitizeSeasonalState(JSON.parse(raw)) : defaultSeasonalState();
  } catch (ignored) {
    return defaultSeasonalState();
  }
}

export function writeSeasonalState(state, { sync = true, dom = true } = {}) {
  const clean = sanitizeSeasonalState(state);
  // The localStorage write is cheap and MUST always happen: cumulative
  // counters (e.g. stats.tilesCleared) gate garland zones and are re-read
  // from storage on the next readSeasonalState(), so skipping the persist
  // would silently discard their in-memory accumulation. DOM repaint and
  // cloud sync are the expensive parts and stay gated by the caller.
  try { profileStorage.setItem(SEASONAL_STORAGE_KEY, JSON.stringify(clean)); }
  catch (ignored) {}
  if (dom) {
    applySeasonalTreeToDom(clean);
    applyFestiveGearToDom(clean);
  }
  if (sync && typeof _hooks.scheduleCloudSync === 'function') {
    _hooks.scheduleCloudSync();
  }
  return clean;
}

// --- Post-20/20 Festive Dress-Up (Santa hats on pilots & garlands on unlocked mech cards) ---
let _pendingFestiveComms = null;
let _selectedFestiveClassId = '';

export function resolvePilotClassId(raceOrClassId) {
  if (!raceOrClassId) return '';
  if (VALID_CLASS_IDS.has(raceOrClassId)) return raceOrClassId;
  return RACE_TO_CLASS_ID[raceOrClassId] || '';
}

export function getUnlockedSeasonalClassIds() {
  const out = [];
  for (const cls of CLASSES) {
    if (isClassUnlocked(cls.id)) out.push(cls.id);
  }
  return out.length ? out : ['adventurer'];
}

export function getMissingFestiveGear(ev) {
  if (!ev) return [];
  const unlocked = getUnlockedSeasonalClassIds();
  const hats = new Set(ev.pilotHats || []);
  const garlands = new Set(ev.mechGarlands || []);
  const missing = [];
  for (const cid of unlocked) {
    if (!hats.has(cid)) missing.push({ kind: 'hat', classId: cid });
    if (!garlands.has(cid)) missing.push({ kind: 'garland', classId: cid });
  }
  return missing;
}

export function hasPilotSantaHat(raceOrClassId, state = null) {
  const cid = resolvePilotClassId(raceOrClassId);
  if (!cid || !isClassUnlocked(cid)) return false;
  const st = state || readSeasonalState();
  const ev = getActiveTreeEvent(st);
  if (ev.stage !== 'active' || ev.showFestiveGear === false) return false;
  return Array.isArray(ev.pilotHats) && ev.pilotHats.includes(cid);
}

// Festive art is a complete portrait, never a floating sticker. Keep the
// regular portrait for locked, uncollected or hidden cosmetics.
export function pilotPortraitForFestiveGear(raceOrClassId, state = null) {
  const cid = resolvePilotClassId(raceOrClassId);
  const race = CLASS_BY_ID[cid]?.race || raceOrClassId;
  if (!cid || !hasPilotSantaHat(cid, state)) return pilotArtPath(race, 'portrait');
  const slug = pilotArtSlug(race);
  const packId = `pilot_festive_${slug}`;
  if (TREE_PACK_PILOT_IDS.includes(packId)) {
    const packed = getTreeAssetUrl(packId);
    if (packed) return packed;
  }
  const versioned = typeof window !== 'undefined' ? window.RAID_FESTIVE_PILOT_ART?.[slug] : null;
  // Without the seasonal pack the festive portrait is not bundled any more;
  // the ordinary portrait (plus the hat gear overlay) is shown instead.
  return versioned || pilotArtPath(race, 'portrait');
}

export function hasMechCardGarland(classId, state = null) {
  if (!classId || !VALID_CLASS_IDS.has(classId) || !isClassUnlocked(classId)) return false;
  const st = state || readSeasonalState();
  const ev = getActiveTreeEvent(st);
  if (ev.stage !== 'active' || ev.showFestiveGear === false) return false;
  return Array.isArray(ev.mechGarlands) && ev.mechGarlands.includes(classId);
}

export function getFestiveGearQuote(classId, kind = 'hat', en = isEn()) {
  const entry = FESTIVE_GEAR_QUOTES[classId] || FESTIVE_GEAR_QUOTES.adventurer;
  if (kind === 'garland') return en ? entry.garlandEn : entry.garlandRu;
  return en ? entry.hatEn : entry.hatRu;
}

export function getFestivePilotName(classId, en = isEn()) {
  const entry = FESTIVE_GEAR_QUOTES[classId] || FESTIVE_GEAR_QUOTES.adventurer;
  return en ? entry.pilotEn : entry.pilotRu;
}

// Russian «для» requires the genitive; English uses the unchanged callsign.
export function getFestivePilotNameFor(classId, en = isEn()) {
  const entry = FESTIVE_GEAR_QUOTES[classId] || FESTIVE_GEAR_QUOTES.adventurer;
  return en ? entry.pilotEn : entry.pilotRuGenitive;
}

export function hasPendingFestiveComms() {
  return _pendingFestiveComms !== null;
}

export function consumePendingFestiveComms() {
  const next = _pendingFestiveComms;
  _pendingFestiveComms = null;
  return next;
}

export function setShowFestiveGear(show) {
  const st = readSeasonalState();
  const ev = getActiveTreeEvent(st);
  ev.showFestiveGear = Boolean(show);
  writeSeasonalState(st);
  return ev.showFestiveGear;
}

export function buildMechGarlandHtml() {
  const url = getTreeAssetUrl('garland');
  return url ? `<img class="mech-garland-strip" src="${url}" alt="" aria-hidden="true">` : '';
}

export function applyFestiveGearToDom(state = null) {
  if (typeof document === 'undefined') return;
  const st = state || readSeasonalState();
  document.querySelectorAll('.pilot-hat-host[data-pilot-class], img[data-pilot-class]').forEach(node => {
    const cid = resolvePilotClassId(node.dataset.pilotClass);
    if (cid) node.dataset.pilotClass = cid; // normalize races for portrait lookup
    const on = Boolean(cid && hasPilotSantaHat(cid, st));
    node.dataset.santaHat = on ? '1' : '0';
    const image = node.tagName === 'IMG' ? node : node.querySelector('img');
    if (cid && image) {
      const src = pilotPortraitForFestiveGear(cid, st);
      if (image.getAttribute('src') !== src) image.setAttribute('src', src);
    }
  });
  document.querySelectorAll('.picker-card-btn[data-class-id]').forEach(btn => {
    const cid = btn.dataset.classId || '';
    const on = Boolean(cid && hasMechCardGarland(cid, st));
    btn.dataset.mechGarland = on ? '1' : '0';
  });
}

export function getActiveTreeEvent(state = null) {
  const st = state || readSeasonalState();
  const seasonId = activeTreeSeasonId();
  if (!st.events[seasonId]) st.events[seasonId] = defaultEventEntry();
  return st.events[seasonId];
}

export function countUniqueRegions(ev) {
  const regs = new Set((ev?.stats?.regionsVisited || []).filter(Boolean));
  for (const id of (ev?.items || [])) {
    const o = TREE_ORNAMENT_BY_ID[id];
    if (o) regs.add(o.region);
  }
  return regs.size;
}

export function getUnlockedEventDay(ev, nowMs = raidNowMs()) {
  if (!ev || ev.stage !== 'active') return 0;
  if (!ev.startedAt) return 1;
  const elapsedDays = Math.floor(Math.max(0, nowMs - ev.startedAt) / 86400000);
  return Math.max(1, Math.min(7, elapsedDays + 1));
}

export function mergeCloudSeasonalState(remoteRaw) {
  if (!remoteRaw || typeof remoteRaw !== 'object') return false;
  const local = readSeasonalState();
  const remote = sanitizeSeasonalState(remoteRaw);
  let changed = false;

  const allKeys = new Set([...Object.keys(local.events), ...Object.keys(remote.events)]);
  for (const ek of allKeys) {
    const l = local.events[ek];
    const r = remote.events[ek];
    if (!r) continue;
    if (!l) {
      local.events[ek] = r;
      changed = true;
      continue;
    }
    if (SEASON_STAGE_ORDER[r.stage] > SEASON_STAGE_ORDER[l.stage]) { l.stage = r.stage; changed = true; }
    if (!l.firstArtifact && r.firstArtifact) { l.firstArtifact = r.firstArtifact; changed = true; }
    if (r.startedAt > 0 && (!l.startedAt || r.startedAt < l.startedAt)) { l.startedAt = r.startedAt; changed = true; }
    for (const id of r.items) {
      if (!l.items.includes(id)) { l.items.push(id); changed = true; }
    }
    if (r.dupes > l.dupes) { l.dupes = r.dupes; changed = true; }
    if (r.stats.specialsKilled > l.stats.specialsKilled) { l.stats.specialsKilled = r.stats.specialsKilled; changed = true; }
    if (r.stats.maxChain > l.stats.maxChain) { l.stats.maxChain = r.stats.maxChain; changed = true; }
    if (r.stats.chains5Plus > l.stats.chains5Plus) { l.stats.chains5Plus = r.stats.chains5Plus; changed = true; }
    if (r.stats.tilesCleared > l.stats.tilesCleared) { l.stats.tilesCleared = r.stats.tilesCleared; changed = true; }
    for (const reg of r.stats.regionsVisited) {
      if (!l.stats.regionsVisited.includes(reg)) { l.stats.regionsVisited.push(reg); changed = true; }
    }
    for (const d of r.claimedDays) {
      if (!l.claimedDays.includes(d)) { l.claimedDays.push(d); changed = true; }
    }
    for (const m of r.claimedMilestones) {
      if (!l.claimedMilestones.includes(m)) { l.claimedMilestones.push(m); changed = true; }
    }
    for (const cid of (r.pilotHats || [])) {
      if (!l.pilotHats.includes(cid)) { l.pilotHats.push(cid); changed = true; }
    }
    for (const cid of (r.mechGarlands || [])) {
      if (!l.mechGarlands.includes(cid)) { l.mechGarlands.push(cid); changed = true; }
    }
    if (r.starLit && !l.starLit) { l.starLit = true; changed = true; }
    if (r.surpriseShown && !l.surpriseShown) { l.surpriseShown = true; changed = true; }
  }

  for (const fid of remote.fortunes.openedIds) {
    if (!local.fortunes.openedIds.includes(fid)) { local.fortunes.openedIds.push(fid); changed = true; }
  }
  for (const fid of remote.fortunes.favorites) {
    if (local.fortunes.openedIds.includes(fid) && !local.fortunes.favorites.includes(fid)) {
      local.fortunes.favorites.push(fid);
      changed = true;
    }
  }
  if (remote.fortunes.unopened > local.fortunes.unopened) {
    local.fortunes.unopened = remote.fortunes.unopened;
    changed = true;
  }

  const mergedRetire = mergeTreeRetireRecords(local.treeRetire, remote.treeRetire);
  if (JSON.stringify(local.treeRetire ?? null) !== JSON.stringify(mergedRetire ?? null)) {
    if (mergedRetire) local.treeRetire = mergedRetire;
    else delete local.treeRetire;
    changed = true;
  }

  if (changed) writeSeasonalState(local, { sync: false });
  return changed;
}

// --- Combat drop & progress hooks -----------------------------------------
function pickRandomUnownedOrnament(ownedSet, preferredRegion = '', rng = Math.random) {
  const regional = preferredRegion
    ? TREE_ORNAMENTS.filter(o => o.region === preferredRegion && !ownedSet.has(o.id))
    : [];
  const pool = regional.length ? regional : TREE_ORNAMENTS.filter(o => !ownedSet.has(o.id));
  if (!pool.length) return null;
  return pool[Math.floor(rng() * pool.length)];
}

function notifyNewlyLitGarlands(beforeLitSet, ev) {
  const celebrationEnd = seasonCelebrationEndAt(activeTreeSeasonId());
  if (raidNowMs() >= celebrationEnd) return;
  const dict = sDict();
  const status = getGarlandZoneStatus(ev);
  const newlyLit = status.zones.filter(z => z.lit && !beforeLitSet.has(z.id));
  if (!newlyLit.length) return;
  const last = newlyLit[newlyLit.length - 1];
  const zoneName = dict.garlandTitles[last.id] || last.id;
  showSeasonalCombatToast(fmt(dict.toastGarlandLit, {
    zone: zoneName,
    lit: status.litZones,
    total: status.totalZones,
  }));
}

export function getGarlandZoneStatus(ev) {
  const zones = HANGAR_GARLAND_ZONES.map(zone => {
    const [rawCur, rawTarget] = zone.progress(ev);
    const target = Math.max(1, Number(rawTarget) || 1);
    const cur = Math.max(0, Math.min(target, Number(rawCur) || 0));
    const lit = Boolean(zone.check(ev));
    const pct = lit ? 100 : Math.round((cur / target) * 100);
    const totalBulbs = zone.id === 'tree_spiral'
      ? TREE_GARLAND_LIGHTS.length
      : zone.strands.reduce((sum, s) => sum + s.length, 0);
    const litBulbs = lit
      ? totalBulbs
      : (cur > 0 ? Math.min(totalBulbs, Math.max(1, Math.floor((cur / target) * totalBulbs))) : 0);
    return { id: zone.id, zone, cur, target, pct, lit, totalBulbs, litBulbs };
  });
  const litZones = zones.filter(z => z.lit).length;
  return { zones, litZones, totalZones: zones.length };
}

// Reuse the same cell type, protection and pickup path as tree ornaments. The
// explicit gear payload is validated in run saves; older builds reject a save
// with an unknown payload instead of mistaking a hat for a tree ornament.
export function festiveGearArtUrl(kind) {
  if (kind !== 'hat' && kind !== 'garland') return '';
  const packed = getTreeAssetUrl(kind);
  if (packed) return packed;
  // Same bundled-build seam as the ornament and festive-portrait art above:
  // a build that ships the artwork inline supplies it without the pack.
  const versioned = typeof window !== 'undefined' ? window.RAID_FESTIVE_GEAR_ART?.[kind] : null;
  return typeof versioned === 'string' && versioned ? versioned : '';
}

function awardFestiveGear(ev, pick) {
  const owned = pick.kind === 'hat' ? ev.pilotHats : ev.mechGarlands;
  if (owned.includes(pick.classId)) return null;
  owned.push(pick.classId);
  _pendingFestiveComms = { classId: pick.classId, kind: pick.kind };
  _selectedFestiveClassId = pick.classId;
  const dict = sDict();
  const pilot = pick.kind === 'hat' ? getFestivePilotNameFor(pick.classId) : getFestivePilotName(pick.classId);
  const cls = CLASS_BY_ID[pick.classId];
  const mech = cls ? cls.name : pick.classId;
  const quote = getFestiveGearQuote(pick.classId, pick.kind);
  const text = pick.kind === 'hat'
    ? fmt(dict.toastPilotHat, { pilot, quote })
    : fmt(dict.toastMechGarland, { mech, pilot, quote });
  return { kind: 'festive_gear', gearKind: pick.kind, classId: pick.classId, quote, text };
}

// Roll physical seasonal loot on a special/boss kill. Nothing is added to the
// collection until the player taps the corresponding board cell.
export function rollSeasonalBoardOrnamentDrop({ region = 'earth', isBoss = false, boardOrnamentIds = [], boardFestiveGear = [], boardHasArtifact = false, canSpawn = true, runState = null, rng = Math.random } = {}) {
  const reg = ['fire', 'air', 'earth', 'water'].includes(region) ? region : 'earth';
  const st = readSeasonalState();
  const ev = getActiveTreeEvent(st);
  const dict = sDict();

  // Physical seasonal loot (ornaments, festive gear AND fortune cookies)
  // shares one cadence: seven full special kills between spawns of any kind,
  // advanced on every special kill whether or not the event is retired.
  // The per-raid budget is per track — three gifts (ornaments/gear) and
  // three cookies — so cookies never eat the progression gear's budget.
  let runDropCount = 0;
  let cookieDropCount = 0;
  let killsSinceRunDrop = 8;
  if (runState) {
    runDropCount = Math.max(0, Math.min(3, Math.floor(Number(runState.seasonalOrnamentsDroppedThisRun) || 0)));
    cookieDropCount = Math.max(0, Math.min(3, Math.floor(Number(runState.seasonalCookiesDroppedThisRun) || 0)));
    killsSinceRunDrop = Math.max(0, Math.min(8, Math.floor(Number(runState.seasonalOrnamentKillsSinceDrop) || 0)));
    killsSinceRunDrop = Math.min(8, killsSinceRunDrop + 1);
    runState.seasonalOrnamentKillsSinceDrop = killsSinceRunDrop;
  }
  const canDrop = canSpawn && (!runState || (runDropCount < 3 && killsSinceRunDrop >= 8));
  const canDropCookie = canSpawn && (!runState || (cookieDropCount < 3 && killsSinceRunDrop >= 8));
  // Spend the gift budget — ornament or gear alike.
  const spendDrop = () => {
    if (!runState) return;
    runState.seasonalOrnamentsDroppedThisRun = runDropCount + 1;
    runState.seasonalOrnamentKillsSinceDrop = 0;
  };
  // Spend the cookie budget (shares the cooldown clock, not the gift count).
  const spendCookieDrop = () => {
    if (!runState) return;
    runState.seasonalCookiesDroppedThisRun = cookieDropCount + 1;
    runState.seasonalOrnamentKillsSinceDrop = 0;
  };

  // «Убрал ёлочку», сезон ещё не начался (до 1 декабря) или уже закрылся
  // по календарю (с 1 февраля) — игрушки и гирлянды не падают. Печеньки
  // судьбы продолжают падать в том же тайминге, что и подарки.
  if (isTreeRetired(st) || isTreeEventOver() || isTreeEventNotStarted()) {
    if (canDropCookie && rng() < (isBoss ? 1.0 : 0.25)) {
      spendCookieDrop();
      return { kind: 'fortune', cookie: true, item: null, toast: dict.toastFortuneTile };
    }
    return null;
  }

  if (ev.stage === 'none') {
    if (!canSpawn || boardHasArtifact) return null;
    const first = pickRandomUnownedOrnament(new Set(boardOrnamentIds), reg, rng) || TREE_ORNAMENTS[0];
    return {
      kind: 'artifact',
      item: first,
      isArtifact: true,
      toast: dict.toastBoardArtifactDrop,
    };
  }

  if (ev.stage !== 'active') return null;

  const beforeLit = new Set(HANGAR_GARLAND_ZONES.filter(z => z.check(ev)).map(z => z.id));
  ev.stats.specialsKilled = (ev.stats.specialsKilled || 0) + 1;
  if (!ev.stats.regionsVisited.includes(reg)) ev.stats.regionsVisited.push(reg);

  const eventDoneBefore = (ev.items || []).length >= TREE_ORNAMENTS.length;
  const unavailable = new Set([...(ev.items || []), ...(boardOrnamentIds || [])]);
  const regionalMissing = TREE_ORNAMENTS.some(o => o.region === reg && !unavailable.has(o.id));
  const anyMissing = TREE_ORNAMENTS.some(o => !unavailable.has(o.id));
  // Once the tree is complete there are no regional ornaments missing, so
  // festive gear uses the same 35% chance (or 100% for an eligible boss).
  const dropChance = isBoss ? 1.0 : (regionalMissing ? 0.55 : 0.35);

  let boardItem = null;
  let boardGear = null;
  let droppedCookie = false;
  const missingGear = eventDoneBefore ? getMissingFestiveGear(ev) : [];
  if (anyMissing && canDrop && rng() < dropChance) {
    boardItem = pickRandomUnownedOrnament(unavailable, regionalMissing ? reg : '', rng);
  } else if (eventDoneBefore) {
    if (missingGear.length > 0) {
      const pending = new Set((boardFestiveGear || []).filter(Boolean).map(g => `${g.kind}:${g.classId}`));
      const available = missingGear.filter(g => !pending.has(`${g.kind}:${g.classId}`));
      if (canDrop && available.length && rng() < dropChance) {
        boardGear = available[Math.floor(rng() * available.length)];
      }
    } else if (canDropCookie && rng() < dropChance) {
      ev.dupes = (ev.dupes || 0) + 1;
      droppedCookie = true;
    }
  }

  // Pending gear is still missing until tapped, so cookies cannot overtake it.
  if (eventDoneBefore && !droppedCookie && missingGear.length === 0 && canDropCookie && rng() < (isBoss ? 1.0 : 0.25)) {
    droppedCookie = true;
  }

  if (boardItem || boardGear) spendDrop();
  else if (droppedCookie) spendCookieDrop();
  // Preserve the existing cloud sync for kill/region quest progress, even when
  // the reward is only lying on the board and no milestone has lit yet.
  writeSeasonalState(st);
  if (boardItem) {
    const name = dict.ornaments[boardItem.id] || boardItem.id;
    return {
      kind: 'ornament',
      item: boardItem,
      isArtifact: false,
      toast: fmt(dict.toastBoardOrnamentDrop, { name }),
    };
  }
  if (boardGear) {
    const pilot = getFestivePilotNameFor(boardGear.classId);
    const mech = CLASS_BY_ID[boardGear.classId]?.name || boardGear.classId;
    return {
      kind: 'festive_gear',
      gear: boardGear,
      toast: boardGear.kind === 'hat'
        ? fmt(dict.toastBoardHatDrop, { pilot })
        : fmt(dict.toastBoardGarlandDrop, { mech }),
    };
  }
  if (droppedCookie) {
    if (!canSpawn) return null;
    return { kind: 'fortune', cookie: true, item: null, toast: dict.toastFortuneTile };
  }
  notifyNewlyLitGarlands(beforeLit, ev);
  return null;
}

// Collect seasonal loot tapped on the combat board (trophy-style, no enemy turn).
export function collectSeasonalOrnament(ornamentId, { isArtifact = false, festiveGear = null, region = 'earth' } = {}) {
  const st = readSeasonalState();
  const ev = getActiveTreeEvent(st);
  const dict = sDict();

  if (festiveGear) {
    const { kind, classId } = festiveGear;
    if (!['hat', 'garland'].includes(kind) || !VALID_CLASS_IDS.has(classId)) return null;
    const owned = kind === 'hat' ? ev.pilotHats : ev.mechGarlands;
    // Another device may have earned the same item while this tile was waiting.
    if (owned.includes(classId)) return { kind: 'duplicate', text: dict.toastFestiveGearOwned };
    if (!isSeasonalEventComplete(ev) || !isClassUnlocked(classId)) {
      return { kind: 'unavailable', keepOnBoard: true, text: dict.toastFestiveGearUnavailable };
    }
    const award = awardFestiveGear(ev, festiveGear);
    writeSeasonalState(st); // the item and pilot reaction are awarded only here
    renderSeasonalGarageBanner();
    return award;
  }

  const item = TREE_ORNAMENT_BY_ID[ornamentId] || TREE_ORNAMENTS[0];
  const reg = ['fire', 'air', 'earth', 'water'].includes(region) ? region : item.region;
  const name = dict.ornaments[item.id] || item.id;

  if (ev.stage === 'none' || (isArtifact && ev.stage === 'none')) {
    ev.stage = 'artifact_found';
    ev.firstArtifact = item.id;
    if (!ev.stats.regionsVisited.includes(reg)) ev.stats.regionsVisited.push(reg);
    writeSeasonalState(st);
    renderSeasonalGarageBanner();
    const text = fmt(dict.toastArtifact, { name });
    return { kind: 'artifact', item, text };
  }

  if (!ev.stats.regionsVisited.includes(reg)) ev.stats.regionsVisited.push(reg);
  if (!ev.items.includes(item.id)) {
    ev.items.push(item.id);
    if (ev.items.length >= 20) ev.starLit = true;
    writeSeasonalState(st);
    applySeasonalTreeToDom(st);
    renderSeasonalGarageBanner();
    const text = fmt(dict.toastOrnament, { name, count: ev.items.length });
    return { kind: 'ornament', item, count: ev.items.length, text };
  }

  // A quest or cloud merge can acquire an ornament while its tile is pending.
  // It must not unlock cookies ahead of the unfinished tree or festive gear.
  ev.dupes = (ev.dupes || 0) + 1;
  if (!isSeasonalEventComplete(ev) || getMissingFestiveGear(ev).length > 0) {
    writeSeasonalState(st);
    return { kind: 'duplicate', item, text: dict.toastOrnamentOwned };
  }
  st.fortunes.unopened = Math.min(500, (st.fortunes.unopened || 0) + 1);
  writeSeasonalState(st);
  renderSeasonalGarageBanner();
  return { kind: 'fortune', item, text: dict.toastFortune };
}

// Печенька на доске: забирается тапом, как трофей, без хода врагов (#100).
// Печеньки доступны всегда — в том числе после «убрать ёлочку».
export function collectFortuneCookie() {
  const st = readSeasonalState();
  st.fortunes.unopened = Math.min(500, (st.fortunes.unopened || 0) + 1);
  writeSeasonalState(st);
  renderSeasonalGarageBanner();
  const dict = sDict();
  return { kind: 'fortune', text: dict.toastFortune };
}

export function isSeasonalEventComplete(ev) {
  return !!ev && ev.stage === 'active' && Array.isArray(ev.items) && ev.items.length >= TREE_ORNAMENTS.length;
}

export function areFortunesAvailable(state = null) {
  const st = state || readSeasonalState();
  if (isTreeRetired(st)) return true; // печеньки живут всегда
  const ev = getActiveTreeEvent(st);
  if (ev.stage === 'none') return true;
  if (!isSeasonalEventComplete(ev)) return false;
  if (getMissingFestiveGear(ev).length === 0) return true;
  return (st.fortunes?.unopened || 0) > 0 || (st.fortunes?.openedIds?.length || 0) > 0;
}

// Legacy public hook: callers now receive the same pending board drop as the
// combat path and must place/claim it instead of granting it immediately.
export function onSeasonalSpecialKill(options = {}) {
  return rollSeasonalBoardOrnamentDrop(options);
}

export function onSeasonalChainResolved(chainLen) {
  const len = Math.floor(Number(chainLen) || 0);
  if (len <= 0) return false;
  const st = readSeasonalState();
  if (isTreeRetired(st)) return false; // ёлочка убрана: огни в архиве, тоста нет
  const ev = getActiveTreeEvent(st);
  if (ev.stage !== 'active') return false;
  // Per-chain thrash guard: a chain that only adds plain stat counters must
  // not repaint the Garage DOM or trigger a cloud sync on every resolution.
  // Milestones (new garland zone lit, new max chain, 5+ chains) are the only
  // events worth repainting / syncing mid-combat. The localStorage write is
  // ALWAYS performed (writeSeasonalState persists cumulatives like
  // tilesCleared, which gate a garland zone and are re-read on the next call).
  const beforeLit = new Set(HANGAR_GARLAND_ZONES.filter(z => z.check(ev)).map(z => z.id));
  const beforeMaxChain = ev.stats.maxChain || 0;
  const beforeChains5 = ev.stats.chains5Plus || 0;
  ev.stats.tilesCleared = (ev.stats.tilesCleared || 0) + len;
  if (len >= 5) ev.stats.chains5Plus = (ev.stats.chains5Plus || 0) + 1;
  if (len > beforeMaxChain) ev.stats.maxChain = len;
  const newChains5 = len >= 5 && ev.stats.chains5Plus > beforeChains5;
  const newMax = len > beforeMaxChain;
  const newGarland = HANGAR_GARLAND_ZONES.some(z => z.check(ev) && !beforeLit.has(z.id));
  const milestone = newChains5 || newMax || newGarland;
  writeSeasonalState(st, { sync: milestone, dom: milestone });
  notifyNewlyLitGarlands(beforeLit, ev);
  return true;
}

// --- Story transitions (Ask Old Man -> Next Garage Entry Surprise) --------
export function completeAskDedArtifactDialog() {
  const st = readSeasonalState();
  const ev = getActiveTreeEvent(st);
  if (ev.stage !== 'artifact_found' && ev.stage !== 'none') return ev;
  const firstId = ev.firstArtifact || TREE_ORNAMENTS[0].id;
  ev.firstArtifact = firstId;
  if (!ev.items.includes(firstId)) ev.items.push(firstId);
  const orn = TREE_ORNAMENT_BY_ID[firstId];
  if (orn && !ev.stats.regionsVisited.includes(orn.region)) ev.stats.regionsVisited.push(orn.region);
  ev.stage = 'surprise_pending';
  if (!ev.startedAt) ev.startedAt = raidNowMs();
  writeSeasonalState(st);
  renderSeasonalGarageBanner();
  return ev;
}

export function onSeasonalGarageEntered({ showSurprisePopup = true } = {}) {
  const st = readSeasonalState();
  const ev = getActiveTreeEvent(st);
  if (isTreeRetired(st)) {
    renderSeasonalGarageBanner();
    return false;
  }
  let activatedNow = false;
  if (ev.stage === 'surprise_pending') {
    ev.stage = 'active';
    if (!ev.startedAt) ev.startedAt = raidNowMs();
    activatedNow = true;
    writeSeasonalState(st);
  } else {
    applySeasonalTreeToDom(st);
  }
  renderSeasonalGarageBanner();
  if (showSurprisePopup && ev.stage === 'active' && !ev.surpriseShown) {
    ev.surpriseShown = true;
    writeSeasonalState(st);
    openSeasonalSurpriseModal();
  }
  return activatedNow;
}

export function setKeepTreeInGarage(enabled) {
  const st = readSeasonalState();
  const ev = getActiveTreeEvent(st);
  ev.keepInGarage = Boolean(enabled);
  writeSeasonalState(st);
  return ev.keepInGarage;
}

// --- Rewards (7-day quests + milestone fallback) --------------------------
export function hasClaimableSeasonalReward(state = null, nowMs = raidNowMs()) {
  const st = state || readSeasonalState();
  const ev = getActiveTreeEvent(st);
  if (ev.stage !== 'active') return false;
  if (isTreeRetired(st)) return false;
  const unlockedDay = getUnlockedEventDay(ev, nowMs);
  for (const cfg of SEASONAL_WEEK_DAYS) {
    if (cfg.day <= unlockedDay && !ev.claimedDays.includes(cfg.day) && cfg.check(ev)) return true;
  }
  for (const ms of TREE_MILESTONES) {
    if (!ev.claimedMilestones.includes(ms.count) && ev.items.length >= ms.count) return true;
  }
  return false;
}

export function claimSeasonalDayQuest(dayNum, nowMs = raidNowMs()) {
  const cfg = SEASONAL_WEEK_DAYS.find(d => d.day === dayNum);
  if (!cfg) return { ok: false, reason: 'invalid' };
  const st = readSeasonalState();
  const ev = getActiveTreeEvent(st);
  if (ev.stage !== 'active') return { ok: false, reason: 'inactive' };
  if (isTreeRetired(st)) return { ok: false, reason: 'retired' };
  if (dayNum > getUnlockedEventDay(ev, nowMs)) return { ok: false, reason: 'locked_day' };
  if (ev.claimedDays.includes(dayNum)) return { ok: false, reason: 'already_claimed' };
  if (!cfg.check(ev)) return { ok: false, reason: 'incomplete' };

  ev.claimedDays.push(dayNum);
  ev.claimedDays.sort((a, b) => a - b);
  const grantedOrnaments = [];
  const owned = new Set(ev.items);
  for (let i = 0; i < (cfg.bonusOrnaments || 0); i++) {
    const next = pickRandomUnownedOrnament(owned);
    if (next) {
      ev.items.push(next.id);
      owned.add(next.id);
      grantedOrnaments.push(next.id);
    }
  }
  if (cfg.star || ev.items.length >= 20) ev.starLit = true;
  if (cfg.rewardTrail) unlockCosmeticId(cfg.rewardTrail, { equip: false, sync: false });
  writeSeasonalState(st);
  return { ok: true, trail: cfg.rewardTrail || '', ornaments: grantedOrnaments, star: !!cfg.star };
}

export function claimTreeMilestone(count) {
  const ms = TREE_MILESTONES.find(m => m.count === count);
  if (!ms) return { ok: false, reason: 'invalid' };
  const st = readSeasonalState();
  const ev = getActiveTreeEvent(st);
  if (isTreeRetired(st)) return { ok: false, reason: 'retired' };
  if (ev.stage !== 'active' || ev.items.length < ms.count) return { ok: false, reason: 'incomplete' };
  if (ev.claimedMilestones.includes(ms.count)) return { ok: false, reason: 'already_claimed' };
  ev.claimedMilestones.push(ms.count);
  ev.claimedMilestones.sort((a, b) => a - b);
  if (ms.star) ev.starLit = true;
  if (ms.trail) unlockCosmeticId(ms.trail, { equip: false, sync: false });
  writeSeasonalState(st);
  return { ok: true, trail: ms.trail || '', star: !!ms.star };
}

// --- Fortune Cookies ------------------------------------------------------
export function crackFortuneCookie() {
  const st = readSeasonalState();
  if ((st.fortunes.unopened || 0) <= 0) return { ok: false, reason: 'empty' };
  st.fortunes.unopened -= 1;
  const openedSet = new Set(st.fortunes.openedIds);
  const unseen = AUTHORED_FORTUNE_QUOTES.filter(q => !openedSet.has(q.id));
  if (!unseen.length) return { ok: false, reason: 'complete' };
  const pick = unseen[Math.floor(Math.random() * unseen.length)];
  if (!openedSet.has(pick.id)) st.fortunes.openedIds.push(pick.id);
  writeSeasonalState(st);
  return { ok: true, quote: pick, remaining: st.fortunes.unopened };
}

export function toggleFavoriteFortune(id) {
  const st = readSeasonalState();
  if (!st.fortunes.openedIds.includes(id)) return false;
  const idx = st.fortunes.favorites.indexOf(id);
  if (idx >= 0) st.fortunes.favorites.splice(idx, 1);
  else st.fortunes.favorites.push(id);
  writeSeasonalState(st);
  return idx < 0;
}

// --- Live SVG Hangar Tree Overlay (zero filter/shadow, pure CSS opacity/transform) --
function buildZoneIgnitionOrder(zone) {
  const order = new Map();
  const maxLen = zone.strands.reduce((m, s) => Math.max(m, s.length), 0);
  let rank = 0;
  for (let i = 0; i < maxLen; i++) {
    for (let s = 0; s < zone.strands.length; s++) {
      if (i < zone.strands[s].length) order.set(`${s}:${i}`, rank++);
    }
  }
  return order;
}

function renderFairyBuckets(buckets, bright) {
  let out = '';
  for (let p = 0; p < buckets.length; p++) {
    if (!buckets[p]) continue;
    out += `<g class="garland-phase tg-p${p}${bright ? ' is-bright' : ''}">${buckets[p]}</g>`;
  }
  return out;
}

function buildTreeSvgMarkup(ev, { interactive = false, selectedId = '' } = {}) {
  const owned = new Set(ev?.items || []);
  const garlandStatus = getGarlandZoneStatus(ev);
  const statusById = Object.fromEntries(garlandStatus.zones.map(z => [z.id, z]));
  const uid = interactive ? 'tm' : 'tg';
  const defsHtml = `<defs>
    <radialGradient id="${uid}-glow-fire"><stop offset="0%" stop-color="#ffbb5c" stop-opacity="0.56"/><stop offset="28%" stop-color="#ff6b1a" stop-opacity="0.30"/><stop offset="60%" stop-color="#e6390f" stop-opacity="0.09"/><stop offset="100%" stop-color="#e6390f" stop-opacity="0"/></radialGradient>
    <radialGradient id="${uid}-glow-air"><stop offset="0%" stop-color="#e6eeff" stop-opacity="0.54"/><stop offset="28%" stop-color="#a6b4ff" stop-opacity="0.28"/><stop offset="60%" stop-color="#7c6eff" stop-opacity="0.09"/><stop offset="100%" stop-color="#7c6eff" stop-opacity="0"/></radialGradient>
    <radialGradient id="${uid}-glow-earth"><stop offset="0%" stop-color="#9effc4" stop-opacity="0.54"/><stop offset="28%" stop-color="#34e87a" stop-opacity="0.28"/><stop offset="60%" stop-color="#14a854" stop-opacity="0.09"/><stop offset="100%" stop-color="#14a854" stop-opacity="0"/></radialGradient>
    <radialGradient id="${uid}-glow-water"><stop offset="0%" stop-color="#9ef5ff" stop-opacity="0.56"/><stop offset="28%" stop-color="#22d3ee" stop-opacity="0.30"/><stop offset="60%" stop-color="#0284c7" stop-opacity="0.09"/><stop offset="100%" stop-color="#0284c7" stop-opacity="0"/></radialGradient>
    <radialGradient id="${uid}-glow-sel"><stop offset="0%" stop-color="#fff0a6" stop-opacity="0.88"/><stop offset="52%" stop-color="#ffd54f" stop-opacity="0.42"/><stop offset="100%" stop-color="#ffd54f" stop-opacity="0"/></radialGradient>
    <radialGradient id="${uid}-bulb-warm"><stop offset="0%" stop-color="#fffef5" stop-opacity="0.98"/><stop offset="30%" stop-color="#ffe49c" stop-opacity="0.62"/><stop offset="68%" stop-color="#ffca66" stop-opacity="0.18"/><stop offset="100%" stop-color="#ffca66" stop-opacity="0"/></radialGradient>
    <radialGradient id="${uid}-bulb-amber"><stop offset="0%" stop-color="#fffdf0" stop-opacity="0.98"/><stop offset="30%" stop-color="#ffbe5c" stop-opacity="0.62"/><stop offset="68%" stop-color="#f59e3d" stop-opacity="0.18"/><stop offset="100%" stop-color="#f59e3d" stop-opacity="0"/></radialGradient>
    <radialGradient id="${uid}-bulb-ivory"><stop offset="0%" stop-color="#ffffff" stop-opacity="0.98"/><stop offset="32%" stop-color="#fff5d6" stop-opacity="0.58"/><stop offset="68%" stop-color="#ffe8b0" stop-opacity="0.16"/><stop offset="100%" stop-color="#ffe8b0" stop-opacity="0"/></radialGradient>
    <radialGradient id="${uid}-bulb-ice"><stop offset="0%" stop-color="#ffffff" stop-opacity="0.98"/><stop offset="30%" stop-color="#96eeff" stop-opacity="0.64"/><stop offset="68%" stop-color="#5cd4ff" stop-opacity="0.18"/><stop offset="100%" stop-color="#5cd4ff" stop-opacity="0"/></radialGradient>
    <radialGradient id="${uid}-bulb-copper"><stop offset="0%" stop-color="#fff8ee" stop-opacity="0.96"/><stop offset="30%" stop-color="#ffb380" stop-opacity="0.60"/><stop offset="68%" stop-color="#f28c52" stop-opacity="0.18"/><stop offset="100%" stop-color="#f28c52" stop-opacity="0"/></radialGradient>
  </defs>`;

  // Keep animated SVG compositor layers capped at 2 global twinkle buckets across
  // ALL 6 zones combined (instead of 36+ per-zone animated layers that exhaust
  // Android/Telegram WebView GPU tile memory and drop backdrop tiles).
  const inView = pt => !interactive || (pt.x >= 21 && pt.x <= 79 && pt.y >= 8 && pt.y <= 87);
  const twinkleBuckets = ['', ''];
  let anyZoneLit = false;

  // Hangar-wide progressive fine fairy lights hugging the painted railings, cables, moldings & stone arches
  const hangarZonesHtml = HANGAR_GARLAND_ZONES.filter(z => z.strands.length > 0).map((zone, zIdx) => {
    const zs = statusById[zone.id];
    if (zs.lit) anyZoneLit = true;
    const order = buildZoneIgnitionOrder(zone);
    let steadyHtml = '';
    let unlitHtml = '';
    const haloR = zs.lit ? 0.86 : 0.72;
    const coreR = zs.lit ? 0.22 : 0.19;
    let bulbCounter = 0;
    for (let sIdx = 0; sIdx < zone.strands.length; sIdx++) {
      const pts = zone.strands[sIdx];
      for (let pIdx = 0; pIdx < pts.length; pIdx++) {
        const pt = pts[pIdx];
        const rank = order.get(`${sIdx}:${pIdx}`) ?? bulbCounter;
        bulbCounter += 1;
        if (!inView(pt)) continue;
        if (rank < zs.litBulbs) {
          const bulb = `<circle cx="${pt.x}" cy="${pt.y}" r="${haloR}" fill="url(#${uid}-bulb-${pt.g || 'warm'})"/>`
            + `<circle cx="${pt.x}" cy="${pt.y}" r="${coreR}" fill="${pt.c}"/>`;
          const slot = (zIdx * 2 + sIdx * 3 + pIdx * 5) % 3;
          if (slot === 0) steadyHtml += bulb;
          else twinkleBuckets[slot - 1] += bulb;
        } else {
          unlitHtml += `<circle cx="${pt.x}" cy="${pt.y}" r="0.14"/>`;
        }
      }
    }
    const unlitGroup = unlitHtml ? `<g class="garland-unlit">${unlitHtml}</g>` : '';
    return `<g class="hangar-garland-zone${zs.lit ? ' is-lit' : ''}" data-garland-zone="${zone.id}">${unlitGroup}${steadyHtml}</g>`;
  }).join('');

  // Pine tree spiral fairy lights tracing the 7 real bronze cables (base gentle glints + progressive supercharge)
  const spiralStatus = statusById.tree_spiral;
  if (spiralStatus.lit) anyZoneLit = true;
  let treeSteadyHtml = '';
  const treeHaloR = spiralStatus.lit ? 0.84 : 0.72;
  const treeCoreR = spiralStatus.lit ? 0.22 : 0.19;
  for (let i = 0; i < TREE_GARLAND_LIGHTS.length; i++) {
    const pt = TREE_GARLAND_LIGHTS[i];
    if (!inView(pt)) continue;
    const slot = (i * 5) % 3;
    if (i < spiralStatus.litBulbs) {
      const bulb = `<circle cx="${pt.x}" cy="${pt.y}" r="${treeHaloR}" fill="url(#${uid}-bulb-${pt.g || 'warm'})"/>`
        + `<circle cx="${pt.x}" cy="${pt.y}" r="${treeCoreR}" fill="${pt.c}"/>`;
      if (slot === 0) treeSteadyHtml += bulb;
      else twinkleBuckets[slot - 1] += bulb;
    } else {
      const dim = `<circle cx="${pt.x}" cy="${pt.y}" r="0.24" fill="${pt.c}"/>`;
      if (slot === 0) treeSteadyHtml += dim;
      else twinkleBuckets[slot - 1] += dim;
    }
  }
  const lightsHtml = `<g class="hangar-garland-zone${spiralStatus.lit ? ' is-lit' : ''}" data-garland-zone="tree_spiral">${treeSteadyHtml}</g>`
    + renderFairyBuckets(twinkleBuckets, anyZoneLit);

  const baseSz = interactive ? 5.6 : 5.0;
  const ornamentsHtml = TREE_ORNAMENTS.filter(o => owned.has(o.id)).map((o, i) => {
    const isSel = interactive && selectedId === o.id;
    const sz = isSel ? baseSz * 1.12 : baseSz;
    const half = (sz / 2).toFixed(2);
    const glowR = (sz * (isSel ? 1.05 : 0.92)).toFixed(2);
    const glowFill = `url(#${uid}-glow-${o.region})`;
    const swayDur = (3.8 + (i % 5) * 0.34).toFixed(2);
    const swayDelay = ((i * 0.73) % 4.4).toFixed(2);
    const artUrl = ornamentArtUrl(o.id);
    return `<g class="tree-ornament-node${interactive ? ' is-interactive' : ''}${isSel ? ' is-selected' : ''}" data-ornament-id="${o.id}" data-region="${o.region}" transform="translate(${o.x} ${o.y})">
      <circle class="tree-ornament-glow" cx="0" cy="0" r="${glowR}" fill="${glowFill}"/>
      ${artUrl ? `<image class="tree-ornament-art" href="${esc(artUrl)}" x="-${half}" y="-${half}" width="${sz.toFixed(2)}" height="${sz.toFixed(2)}" preserveAspectRatio="xMidYMid meet" style="animation-duration:${swayDur}s;animation-delay:-${swayDelay}s"/>` : ''}
    </g>`;
  }).join('');

  const starHtml = ev?.starLit ? `
    <g class="tree-crown-star" transform="translate(50 11.8)">
      <circle cx="0" cy="0" r="5.2" fill="url(#${uid}-glow-sel)"/>
      <polygon points="0,-3.8 1.0,-1.15 3.8,-1.15 1.55,0.58 2.4,3.4 0,1.7 -2.4,3.4 -1.55,0.58 -3.8,-1.15 -1.0,-1.15" fill="#ffd54f" stroke="#fff9c4" stroke-width="0.34"/>
    </g>` : '';

  const vb = interactive ? '22.09 9 55.81 77' : '0 0 100 100';
  const par = interactive ? 'xMidYMid meet' : 'xMidYMid slice';
  return `<svg class="hangar-tree-svg" viewBox="${vb}" preserveAspectRatio="${par}" aria-hidden="${interactive ? 'false' : 'true'}">${defsHtml}${hangarZonesHtml}${lightsHtml}${ornamentsHtml}${starHtml}</svg>`;
}

export function applySeasonalTreeToDom(state = null) {
  if (typeof document === 'undefined') return;
  const st = state || readSeasonalState();
  const ev = getActiveTreeEvent(st);
  const showTree = ev.stage === 'active' && ev.keepInGarage !== false && !isTreeRetired(st) && !isTreeEventNotStarted();
  if (showTree) preloadGarageTreeArt();
  syncGarageTreeBackgroundVar();
  document.documentElement?.setAttribute('data-raid-tree', showTree ? 'active' : 'off');
  const overlay = el('garage-tree-overlay');
  if (overlay) {
    overlay.hidden = !showTree;
    overlay.innerHTML = showTree ? buildTreeSvgMarkup(ev, { interactive: false }) : '';
  }
}

export function renderSeasonalGarageBanner() {
  const host = el('garage-seasonal-banner');
  if (!host) return;
  const st = readSeasonalState();
  const ev = getActiveTreeEvent(st);
  const dict = sDict();

  // Ёлка убрана (#100): баннер только про печеньки; ёлки и музыки нет.
  if (isTreeRetired(st)) {
    const n = st.fortunes.unopened || 0;
    if (n <= 0) { host.hidden = true; host.innerHTML = ''; return; }
    host.hidden = false;
    host.className = 'garage-seasonal-banner is-active is-cookies';
    host.innerHTML = `
      <div class="gsb-active-row">
        <button type="button" class="gsb-btn" id="gsb-open-fortunes-btn">
          <span class="gsb-title">🍪 ${esc(dict.cookieBannerTitle)}<span class="gsb-dot" aria-hidden="true"></span></span>
          <span class="gsb-sub">${esc(fmt(dict.cookieBannerSub, { n }))}</span>
        </button>
      </div>`;
    host.querySelector('#gsb-open-fortunes-btn')?.addEventListener('click', () => openSeasonalTreeModal('fortunes'));
    return;
  }

  if (isTreeEventNotStarted()) {
    host.hidden = true;
    host.innerHTML = '';
    return;
  }

  if (ev.stage === 'none') {
    host.hidden = true;
    host.innerHTML = '';
    return;
  }

  host.hidden = false;
  if (ev.stage === 'artifact_found') {
    if (isTreeEventOver()) { host.hidden = true; host.innerHTML = ''; return; }
    host.className = 'garage-seasonal-banner is-artifact';
    host.innerHTML = `
      <button type="button" class="gsb-btn" id="gsb-ask-ded-btn">
        <span class="gsb-title">${esc(dict.bannerAskDed)}</span>
        <span class="gsb-sub">${esc(dict.bannerAskSub)}</span>
      </button>`;
    host.querySelector('#gsb-ask-ded-btn')?.addEventListener('click', () => openAskDedArtifactModal());
    return;
  }

  if (ev.stage === 'surprise_pending') {
    host.className = 'garage-seasonal-banner is-pending';
    host.innerHTML = `
      <div class="gsb-static">
        <span class="gsb-title">${esc(dict.bannerPending)}</span>
        <span class="gsb-sub">${esc(dict.bannerPendingSub)}</span>
      </div>`;
    return;
  }

  // stage === 'active'
  const fortunesOpen = areFortunesAvailable(st);
  const hasDot = hasClaimableSeasonalReward(st) || (fortunesOpen && (st.fortunes.unopened || 0) > 0);
  const cookieTag = (fortunesOpen && (st.fortunes.unopened || 0) > 0)
    ? ` · ${fmt(dict.bannerCookieHint, { n: st.fortunes.unopened })}`
    : '';
  // Колокольчики — тема ивента: с 1 февраля кнопки музыки в баннере нет.
  const hasNyMusic = !isTreeEventOver()
    && (typeof _hooks.hasNewYearMusicTrack === 'function' ? _hooks.hasNewYearMusicTrack() : false);
  const nyMusicOn = (typeof _hooks.getMusicTheme === 'function' ? _hooks.getMusicTheme() : 'default') === 'newyear';
  const musicBtnHtml = hasNyMusic
    ? `<button type="button" class="gsb-music-btn${nyMusicOn ? ' is-active' : ''}" id="gsb-newyear-music-btn" aria-pressed="${nyMusicOn ? 'true' : 'false'}" aria-label="${esc(dict.newYearMusicBannerAria)}" title="${esc(dict.newYearMusicLabel)}">${esc(nyMusicOn ? dict.newYearMusicBannerOn : dict.newYearMusicBannerOff)}</button>`
    : '';
  host.className = 'garage-seasonal-banner is-active';
  host.innerHTML = `
    <div class="gsb-active-row">
      <button type="button" class="gsb-btn" id="gsb-open-tree-btn">
        <span class="gsb-title">${esc(dict.bannerTreeTitle)}${hasDot ? '<span class="gsb-dot" aria-hidden="true"></span>' : ''}</span>
        <span class="gsb-sub">${esc(fmt(dict.bannerTreeSub, { count: ev.items.length }) + cookieTag)}</span>
      </button>
      ${musicBtnHtml}
    </div>`;
  host.querySelector('#gsb-open-tree-btn')?.addEventListener('click', () => openSeasonalTreeModal('tree'));
  host.querySelector('#gsb-newyear-music-btn')?.addEventListener('click', () => toggleNewYearMusicTheme());
}

export function syncSeasonalMusicUi() {
  const active = (typeof _hooks.getMusicTheme === 'function' ? _hooks.getMusicTheme() : 'default') === 'newyear';
  const dict = sDict();
  const bannerBtn = el('gsb-newyear-music-btn');
  if (bannerBtn) {
    bannerBtn.classList.toggle('is-active', active);
    bannerBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
    bannerBtn.textContent = active ? dict.newYearMusicBannerOn : dict.newYearMusicBannerOff;
  }
  const modalToggle = el('seasonal-newyear-music-toggle');
  if (modalToggle) modalToggle.checked = active;
}

export function toggleNewYearMusicTheme(forceNewYear = null) {
  const cur = (typeof _hooks.getMusicTheme === 'function' ? _hooks.getMusicTheme() : 'default') === 'newyear';
  const next = forceNewYear === null ? !cur : Boolean(forceNewYear);
  if (typeof _hooks.setMusicTheme === 'function') {
    _hooks.setMusicTheme(next ? 'newyear' : 'default', { autoplay: true, enableIfMuted: next });
  }
  syncSeasonalMusicUi();
  _hooks.onMusicThemeChanged?.();
  const dict = sDict();
  showSeasonalCombatToast(next ? dict.newYearMusicToastOn : dict.newYearMusicToastOff);
  return next;
}

// --- Modals (Ask Old Man / Surprise / Full Hangar Tree + 7d Quests + Cookies) ---
let _seasonalModalOpen = false;
let _seasonalTab = 'tree';
let _selectedOrnamentId = '';
let _lastCrackedQuote = null;
let _fortuneFavOnly = false;

export function isSeasonalModalOpen() {
  return _seasonalModalOpen;
}

export function closeSeasonalModal() {
  const modal = el('seasonal-modal');
  if (modal) modal.hidden = true;
  document.documentElement?.removeAttribute('data-seasonal-open');
  if (_seasonalModalOpen) {
    _seasonalModalOpen = false;
    _hooks.onModalToggle?.(false);
  }
}

function showSeasonalModalContent(titleText, bodyBuilder, { showTabs = false } = {}) {
  const modal = el('seasonal-modal');
  const title = el('seasonal-modal-title');
  const tabs = el('seasonal-tabs');
  const body = el('seasonal-body');
  if (!modal || !body) return;
  if (title) title.textContent = titleText;
  if (tabs) tabs.hidden = !showTabs;
  body.innerHTML = '';
  bodyBuilder(body);
  modal.hidden = false;
  document.documentElement?.setAttribute('data-seasonal-open', '1');
  if (!_seasonalModalOpen) {
    _seasonalModalOpen = true;
    _hooks.onModalToggle?.(true);
  }
}

export function openAskDedArtifactModal() {
  if (isTreeEventOver()) return;
  const dict = sDict();
  const st = readSeasonalState();
  const ev = getActiveTreeEvent(st);
  const orn = TREE_ORNAMENT_BY_ID[ev.firstArtifact] || TREE_ORNAMENTS[0];
  const ornName = dict.ornaments[orn.id] || orn.id;

  showSeasonalModalContent(dict.askModalTitle, body => {
    const card = document.createElement('div');
    card.className = 'seasonal-story-card';
    const artifactArt = ornamentArtUrl(orn.id);
    card.innerHTML = `
      <div class="seasonal-story-head">
        <img class="seasonal-ded-avatar" data-pilot-class="adventurer" src="${esc(pilotPortraitForFestiveGear('adventurer'))}" alt="" decoding="async">
        <div class="seasonal-story-meta">
          <strong>${esc(dict.askModalSpeaker)}</strong>
          <span class="seasonal-artifact-chip" style="border-color:${orn.color};color:${orn.accent}">${artifactArt ? `<img class="seasonal-artifact-art" src="${esc(artifactArt)}" alt="" decoding="async">` : `<span class="seasonal-artifact-glyph" aria-hidden="true">${esc(orn.glyph || '')}</span>`} ${esc(ornName)}</span>
        </div>
      </div>
      <div class="seasonal-story-lines">
        ${dict.askModalLines.map(line => `<p>${esc(line).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/\*([^*]+)\*/g, '<em>$1</em>')}</p>`).join('')}
      </div>
      <button type="button" class="btn seasonal-primary-btn" id="seasonal-ask-confirm">${esc(dict.askModalBtn)}</button>
    `;
    card.querySelector('#seasonal-ask-confirm')?.addEventListener('click', () => {
      completeAskDedArtifactDialog();
      closeSeasonalModal();
    });
    body.appendChild(card);
  }, { showTabs: false });
}

export function openSeasonalSurpriseModal() {
  const dict = sDict();
  showSeasonalModalContent(dict.surpriseTitle, body => {
    const card = document.createElement('div');
    card.className = 'seasonal-story-card is-surprise';
    card.innerHTML = `
      <div class="seasonal-story-head">
        <img class="seasonal-ded-avatar" data-pilot-class="adventurer" src="${esc(pilotPortraitForFestiveGear('adventurer'))}" alt="" decoding="async">
        <div class="seasonal-story-meta">
          <strong>${esc(dict.askModalSpeaker)}</strong>
        </div>
      </div>
      <div class="seasonal-story-lines"><p>${esc(dict.surpriseBody)}</p></div>
      <div class="seasonal-story-actions">
        <button type="button" class="btn seasonal-primary-btn" id="seasonal-surprise-view">${esc(dict.surpriseBtnOpen)}</button>
        <button type="button" class="btn seasonal-ghost-btn" id="seasonal-surprise-later">${esc(dict.surpriseBtnLater)}</button>
      </div>
    `;
    card.querySelector('#seasonal-surprise-view')?.addEventListener('click', () => openSeasonalTreeModal('tree'));
    card.querySelector('#seasonal-surprise-later')?.addEventListener('click', () => closeSeasonalModal());
    body.appendChild(card);
  }, { showTabs: false });
}

// --- «Можно и убрать ёлочку» (#100): добровольное выключение с 2027-01-15 ---
// Игрок выбирает один сувенир: след пальца из заработанных ёлкой либо значок
// Топа «🎄 Ель». Остальные (owned) ёлочные следы уходят в архив и закрываются
// в гардеробе до 2027-12-01. Печеньки судьбы не трогаем.
// Авто-архив ивента «Ёлка» с 1 февраля 2027 (решение владельца 2026-12-11):
// если игрок так и не нажал «Убрать ёлочку», следы всё равно уходят в архив,
// как только празднование кончилось. Сувенир при этом не назначается — его
// выбирают в «Облике» без срока, так что выбора никто не лишает.
export function maybeAutoRetireTree(nowMs = raidNowMs()) {
  if (!isTreeEventOver(nowMs)) return false;
  const st = readSeasonalState();
  if (isTreeRetired(st)) return false;
  const ev = getActiveTreeEvent(st);
  const cos = readCosmeticsState();
  const owned = new Set(cos.unlocked || []);
  const ownedTrails = TREE_TRAIL_IDS.filter(id => owned.has(id));
  // Игрок без ёлки ничего не архивирует: у него и так пусто.
  if (ev.stage !== 'active' && !ownedTrails.length) return false;
  st.treeRetire = sanitizeTreeRetire({
    retiredAt: nowMs,
    souvenirKind: '',
    souvenirId: '',
    archivedTrails: ownedTrails,
  });
  // Надетый ёлочный след снимаем: архивный след не носится, а сувенир ещё не выбран.
  if (cos.equipped?.trail && ownedTrails.includes(cos.equipped.trail)) {
    cos.equipped.trail = '';
    writeCosmeticsState(cos, { sync: true });
  }
  writeSeasonalState(st);
  return true;
}

// Одноразовый выбор сувенира ёлки после архива: пишем в ту же запись
// `treeRetire`, что и ручная уборка. Выбор окончательный, срока нет.
export function chooseTreeSouvenir(kind, id) {
  const st = readSeasonalState();
  const rec = sanitizeTreeRetire(st.treeRetire);
  if (!rec || rec.souvenirKind) return false;
  const cos = readCosmeticsState();
  const owned = new Set(cos.unlocked || []);
  let souvenirKind = '';
  let souvenirId = '';
  if (kind === 'trail' && TREE_TRAIL_IDS.includes(id) && owned.has(id)) { souvenirKind = 'trail'; souvenirId = id; }
  else if (kind === 'badge' && id === TREE_TOP_BADGE_ID && owned.has(id)) { souvenirKind = 'badge'; souvenirId = id; }
  else return false;
  st.treeRetire = sanitizeTreeRetire({ ...rec, souvenirKind, souvenirId });
  writeSeasonalState(st);
  return true;
}

export function openTreeRetireConfirm() {
  const dict = sDict();
  const st = readSeasonalState();
  if (isTreeRetired(st) || !isTreeRetireOpen()) return;
  const ev = getActiveTreeEvent(st);
  if (ev?.stage !== 'active') return;
  const cos = readCosmeticsState();
  const owned = new Set(cos.unlocked || []);
  const ownedTrails = TREE_TRAIL_IDS.filter(id => owned.has(id));
  const badgeAvailable = owned.has(TREE_TOP_BADGE_ID);
  const options = [
    ...ownedTrails.map(id => ({ kind: 'trail', id, label: trailLabel(id) })),
    ...(badgeAvailable ? [{ kind: 'badge', id: TREE_TOP_BADGE_ID, label: dict.retireSouvenirBadge }] : []),
  ];
  const optionsHtml = options.length
    ? `<div class="tree-retire-options">${options.map((o, i) => `
        <label class="tree-retire-option">
          <input type="radio" name="tree-retire-souvenir" value="${esc(`${o.kind}:${o.id}`)}"${i === 0 ? ' checked' : ''}>
          <span>${esc(o.label)}</span>
        </label>`).join('')}</div>`
    : `<p class="tree-retire-none">${esc(dict.retireSouvenirNone)}</p>`;
  showSeasonalModalContent(dict.retireTitle, body => {
    const wrap = document.createElement('div');
    wrap.className = 'tree-retire-confirm';
    wrap.innerHTML = `
      <p class="tree-retire-intro">${esc(dict.retireIntro)}</p>
      ${options.length ? `<div class="tree-retire-label">${esc(dict.retireSouvenirLabel)}</div>` : ''}
      ${optionsHtml}
      <div class="tree-retire-actions">
        <button type="button" class="btn seasonal-primary-btn" id="tree-retire-confirm-btn">${esc(dict.retireConfirm)}</button>
        <button type="button" class="seasonal-ghost-btn" id="tree-retire-cancel-btn">${esc(dict.retireCancel)}</button>
      </div>`;
    body.appendChild(wrap);
    wrap.querySelector('#tree-retire-cancel-btn')?.addEventListener('click', () => { renderSeasonalTreeModal(); });
    wrap.querySelector('#tree-retire-confirm-btn')?.addEventListener('click', () => {
      const picked = wrap.querySelector('input[name="tree-retire-souvenir"]:checked')?.value || '';
      const sep = picked.indexOf(':');
      const kind = sep > 0 ? picked.slice(0, sep) : '';
      const id = sep > 0 ? picked.slice(sep + 1) : '';
      applyTreeRetire(kind === 'trail' || kind === 'badge' ? kind : '', id);
    });
  }, { showTabs: false });
}

function applyTreeRetire(kind, id) {
  const dict = sDict();
  const st = readSeasonalState();
  if (isTreeRetired(st)) return;
  const ev = getActiveTreeEvent(st);
  if (!ev || ev.stage !== 'active') return;
  const cos = readCosmeticsState();
  const owned = new Set(cos.unlocked || []);
  let souvenirKind = '';
  let souvenirId = '';
  if (kind === 'trail' && TREE_TRAIL_IDS.includes(id) && owned.has(id)) { souvenirKind = 'trail'; souvenirId = id; }
  else if (kind === 'badge' && id === TREE_TOP_BADGE_ID && owned.has(id)) { souvenirKind = 'badge'; souvenirId = id; }
  // «Остальное в архив»: все owned ёлочные следы, кроме выбранного сувенира.
  const archivedTrails = TREE_TRAIL_IDS.filter(tid => owned.has(tid) && tid !== souvenirId);
  st.treeRetire = { retiredAt: raidNowMs(), souvenirKind, souvenirId, archivedTrails };
  // Надетое уходит в архив — перевешиваем на сувенир (или снимаем).
  if (cos.equipped?.trail && archivedTrails.includes(cos.equipped.trail)) {
    cos.equipped.trail = souvenirKind === 'trail' ? souvenirId : '';
    writeCosmeticsState(cos, { sync: true });
  }
  // «Убрана ёлочка» — новогодние колокола тоже выключаем.
  if (typeof _hooks.getMusicTheme === 'function' && _hooks.getMusicTheme() === 'newyear'
      && typeof _hooks.setMusicTheme === 'function') {
    _hooks.setMusicTheme('default', { autoplay: true, enableIfMuted: false });
    syncSeasonalMusicUi();
    _hooks.onMusicThemeChanged?.();
  }
  writeSeasonalState(st);
  closeSeasonalModal();
  renderSeasonalGarageBanner();
  showSeasonalCombatToast(dict.retireDone);
}

export function openSeasonalTreeModal(tab = 'tree') {
  const st = readSeasonalState();
  if (isTreeRetired(st)) {
    _seasonalTab = 'fortunes';
    renderSeasonalTreeModal();
    return;
  }
  if (isTreeEventNotStarted()) return;
  const fortunesOpen = areFortunesAvailable(st);
  const allowed = fortunesOpen ? ['tree', 'quests', 'fortunes'] : ['tree', 'quests'];
  _seasonalTab = allowed.includes(tab) ? tab : 'tree';
  renderSeasonalTreeModal();
}

export function renderSeasonalTreeModal() {
  const dict = sDict();
  const st = readSeasonalState();
  const ev = getActiveTreeEvent(st);
  const retired = isTreeRetired(st);
  const fortunesOpen = areFortunesAvailable(st);
  if (retired) _seasonalTab = 'fortunes';
  else if (!fortunesOpen && _seasonalTab === 'fortunes') _seasonalTab = 'tree';

  const tabsEl = el('seasonal-tabs');
  if (tabsEl) {
    const hasQuestDot = hasClaimableSeasonalReward(st);
    const cookieN = st.fortunes.unopened || 0;
    tabsEl.querySelectorAll('[data-seasonal-tab]').forEach(btn => {
      const t = btn.dataset.seasonalTab;
      if (retired) btn.hidden = t !== 'fortunes';
      else if (t === 'fortunes') btn.hidden = !fortunesOpen;
      const active = t === _seasonalTab;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
      if (t === 'tree') btn.textContent = dict.tabTree;
      else if (t === 'quests') btn.innerHTML = `${esc(dict.tabQuests)}${hasQuestDot ? '<span class="gsb-dot inline" aria-hidden="true"></span>' : ''}`;
      else if (t === 'fortunes') btn.innerHTML = `${esc(dict.tabFortunes)}${cookieN > 0 ? `<span class="seasonal-pill">${cookieN}</span>` : ''}`;
    });
  }

  showSeasonalModalContent(retired ? `🍪 ${dict.cookieBannerTitle}` : dict.modalTitle, body => {
    if (_seasonalTab === 'tree') renderTreeViewerTab(body, st, ev, dict);
    else if (_seasonalTab === 'quests') renderQuestsTab(body, st, ev, dict);
    else renderFortunesTab(body, st, dict);
  }, { showTabs: !retired });
}

function renderTreeViewerTab(body, st, ev, dict) {
  const owned = new Set(ev.items);
  const selectedOrn = (_selectedOrnamentId && owned.has(_selectedOrnamentId))
    ? TREE_ORNAMENT_BY_ID[_selectedOrnamentId]
    : (ev.items.length ? TREE_ORNAMENT_BY_ID[ev.items[ev.items.length - 1]] : null);

  const stage = document.createElement('div');
  stage.className = 'tree-viewer-scene';
  stage.innerHTML = buildTreeSvgMarkup(ev, { interactive: true, selectedId: selectedOrn?.id || '' });
  stage.querySelectorAll('[data-ornament-id]').forEach(node => {
    node.addEventListener('click', () => {
      _selectedOrnamentId = node.dataset.ornamentId || '';
      renderSeasonalTreeModal();
    });
  });

  const info = document.createElement('div');
  info.className = 'tree-viewer-info';
  const selectedArt = selectedOrn ? ornamentArtUrl(selectedOrn.id) : '';
  const inspectText = selectedOrn
    ? `<div class="tree-inspect-card"><span class="tree-inspect-glyph" data-region="${selectedOrn.region}">${selectedArt ? `<img class="tree-inspect-art" src="${esc(selectedArt)}" alt="" decoding="async">` : esc(selectedOrn.glyph || '')}</span><div><strong>${esc(dict.ornaments[selectedOrn.id] || selectedOrn.id)}</strong><small>${esc(fmt(dict.treePilotNote, { pilot: selectedOrn.pilot, region: dict.regionNames[selectedOrn.region] }))}</small></div></div>`
    : `<p class="tree-hint">${esc(dict.treeTapHint)}</p>`;

  const regionsGrid = ['fire', 'air', 'earth', 'water'].map(reg => {
    const list = TREE_ORNAMENTS.filter(o => o.region === reg);
    const have = list.filter(o => owned.has(o.id)).length;
    const pills = list.map(o => {
      const has = owned.has(o.id);
      const isSel = selectedOrn && selectedOrn.id === o.id;
      if (has) {
        const artUrl = ornamentArtUrl(o.id);
        return `<button type="button" class="tree-reg-dot is-owned${isSel ? ' is-selected' : ''}" data-pick-orn="${o.id}" data-region="${o.region}" title="${esc(dict.ornaments[o.id])}">${artUrl ? `<img class="tree-reg-art" src="${esc(artUrl)}" alt="" decoding="async">` : esc(o.glyph || '·')}</button>`;
      }
      return `<span class="tree-reg-dot" title="${esc(dict.ornaments[o.id])}">·</span>`;
    }).join('');
    return `<div class="tree-reg-row"><span>${esc(dict.regionNames[reg])} <b>${have}/5</b></span><div class="tree-reg-dots">${pills}</div></div>`;
  }).join('');

  // Колокольчики — тема ивента: с 1 февраля тумблера музыки в окне нет.
  const hasNyMusic = !isTreeEventOver()
    && (typeof _hooks.hasNewYearMusicTrack === 'function' ? _hooks.hasNewYearMusicTrack() : false);
  const nyMusicOn = (typeof _hooks.getMusicTheme === 'function' ? _hooks.getMusicTheme() : 'default') === 'newyear';
  const nyMusicToggleHtml = hasNyMusic
    ? `<label class="settings-row tree-switch-row">
      <span>🔔 ${esc(dict.newYearMusicLabel)}<small>${esc(dict.newYearMusicHint)}</small></span>
      <input type="checkbox" id="seasonal-newyear-music-toggle" role="switch"${nyMusicOn ? ' checked' : ''}>
    </label>`
    : '';

  const garlandStatus = getGarlandZoneStatus(ev);
  const garlandText = garlandStatus.litZones >= garlandStatus.totalZones
    ? fmt(dict.garlandSummaryAll, { lit: garlandStatus.litZones, total: garlandStatus.totalZones })
    : fmt(dict.garlandSummary, { lit: garlandStatus.litZones, total: garlandStatus.totalZones });
  const garlandDotsHtml = garlandStatus.zones.map(z => {
    const cls = z.lit ? 'is-lit' : (z.litBulbs > 0 ? 'is-partial' : '');
    const title = `${dict.garlandTitles[z.id] || z.id} (${z.cur}/${z.target})`;
    return `<span class="tg-lamp ${cls}" title="${esc(title)}" aria-hidden="true"></span>`;
  }).join('');

  const canRetire = ev.stage === 'active' && !isTreeRetired(st) && isTreeRetireOpen();
  const retireHtml = canRetire
    ? `<div class="tree-retire-box"><button type="button" class="seasonal-ghost-btn" id="seasonal-retire-btn">${esc(dict.retireButton)}</button></div>`
    : '';

  const unlockedIds = getUnlockedSeasonalClassIds();
  const ownedHats = unlockedIds.filter(cid => (ev.pilotHats || []).includes(cid));
  const ownedGarlands = unlockedIds.filter(cid => (ev.mechGarlands || []).includes(cid));
  const showFestiveSection = isSeasonalEventComplete(ev) || ownedHats.length > 0 || ownedGarlands.length > 0;
  const festiveToggleHtml = showFestiveSection
    ? `<label class="settings-row tree-switch-row">
      <span>${esc(dict.festiveToggle)}</span>
      <input type="checkbox" id="seasonal-festive-gear-toggle" role="switch"${ev.showFestiveGear !== false ? ' checked' : ''}>
    </label>`
    : '';

  let festiveSectionHtml = '';
  if (showFestiveSection) {
    const allDressed = ownedHats.length >= unlockedIds.length && ownedGarlands.length >= unlockedIds.length;
    const dressedIds = unlockedIds.filter(cid => ownedHats.includes(cid) || ownedGarlands.includes(cid));
    const selCid = (_selectedFestiveClassId && dressedIds.includes(_selectedFestiveClassId))
      ? _selectedFestiveClassId
      : (dressedIds[dressedIds.length - 1] || '');
    const cardsHtml = unlockedIds.map(cid => {
      const cls = CLASS_BY_ID[cid];
      if (!cls) return '';
      const hasHat = ownedHats.includes(cid);
      const hasGarland = ownedGarlands.includes(cid);
      const hasAny = hasHat || hasGarland;
      const isSel = cid === selCid;
      const pilotName = getFestivePilotName(cid);
      return `<button type="button" class="tree-festive-chip${hasAny ? ' is-dressed' : ''}${isSel ? ' is-selected' : ''}" data-festive-cid="${cid}"${hasAny ? '' : ' disabled'}>
        <span class="pilot-hat-host tree-festive-avatar-wrap" data-pilot-class="${cid}" data-santa-hat="${hasHat && ev.showFestiveGear !== false ? '1' : '0'}">
          <img class="tree-festive-avatar" src="${esc(pilotPortraitForFestiveGear(cid, st))}" alt="" decoding="async">
        </span>
        <span class="tree-festive-name">${esc(pilotName)}</span>
        <span class="tree-festive-marks">
          <span class="tfm-badge${hasHat ? ' is-on' : ''}" title="${esc(dict.festiveHatLabel)}">🎅</span>
          <span class="tfm-badge${hasGarland ? ' is-on' : ''}" title="${esc(dict.festiveGarlandLabel)}">✨</span>
        </span>
      </button>`;
    }).join('');

    let quoteHtml = `<p class="tree-festive-hint">${esc(dict.festiveQuoteHint)}</p>`;
    if (selCid) {
      const hasHat = ownedHats.includes(selCid);
      const hasGarland = ownedGarlands.includes(selCid);
      const lines = [];
      if (hasHat) lines.push(`<p><b>🎅</b> «${esc(getFestiveGearQuote(selCid, 'hat'))}»</p>`);
      if (hasGarland) lines.push(`<p><b>✨</b> «${esc(getFestiveGearQuote(selCid, 'garland'))}»</p>`);
      quoteHtml = `<div class="tree-festive-quote"><strong>${esc(getFestivePilotName(selCid))}</strong>${lines.join('')}</div>`;
    }

    festiveSectionHtml = `<div class="tree-festive-box">
      <div class="tree-festive-head">
        <strong>${esc(dict.festiveTitle)}</strong>
        <span class="tree-festive-count${allDressed ? ' is-done' : ''}">${esc(allDressed ? dict.festiveAllDone : fmt(dict.festiveCount, { hats: ownedHats.length, garlands: ownedGarlands.length, total: unlockedIds.length }))}</span>
      </div>
      <p class="tree-festive-sub">${esc(dict.festiveSub)}</p>
      <div class="tree-festive-grid">${cardsHtml}</div>
      ${quoteHtml}
    </div>`;
  }

  info.innerHTML = `
    <div class="tree-progress-head">
      <strong>${esc(fmt(dict.treeCount, { count: ev.items.length }))}</strong>
      <span class="tree-star-state${ev.starLit ? ' is-lit' : ''}">${esc(ev.starLit ? dict.treeStarReady : dict.treeStarLocked)}</span>
    </div>
    <button type="button" class="tree-garland-strip${garlandStatus.litZones >= garlandStatus.totalZones ? ' is-all-lit' : ''}" id="tree-open-garlands-btn">
      <span class="tgs-label">${esc(garlandText)}</span>
      <span class="tgs-lamps">${garlandDotsHtml}</span>
    </button>
    ${inspectText}
    <div class="tree-switches-box">
      <label class="settings-row tree-switch-row">
        <span>${esc(dict.treeGarageToggle)}</span>
        <input type="checkbox" id="seasonal-keep-tree" role="switch"${ev.keepInGarage !== false ? ' checked' : ''}>
      </label>
      ${festiveToggleHtml}
      ${nyMusicToggleHtml}
    </div>
    ${festiveSectionHtml}
    ${retireHtml}
    <div class="tree-regions-box">
      <div class="tree-regions-title">${esc(dict.treeRegionsTitle)}</div>
      ${regionsGrid}
    </div>
    <p class="tree-intro-note">${esc(dict.treeIntro)}</p>
  `;
  info.querySelector('#tree-open-garlands-btn')?.addEventListener('click', () => {
    openSeasonalTreeModal('quests');
  });
  info.querySelector('#seasonal-keep-tree')?.addEventListener('change', e => {
    setKeepTreeInGarage(!!e.target.checked);
  });
  info.querySelector('#seasonal-festive-gear-toggle')?.addEventListener('change', e => {
    setShowFestiveGear(!!e.target.checked);
    renderSeasonalTreeModal();
  });
  info.querySelector('#seasonal-newyear-music-toggle')?.addEventListener('change', e => {
    toggleNewYearMusicTheme(Boolean(e.target.checked));
  });
  info.querySelector('#seasonal-retire-btn')?.addEventListener('click', () => {
    openTreeRetireConfirm();
  });
  info.querySelectorAll('[data-festive-cid]').forEach(btn => {
    btn.addEventListener('click', () => {
      _selectedFestiveClassId = btn.dataset.festiveCid || '';
      renderSeasonalTreeModal();
    });
  });
  info.querySelectorAll('[data-pick-orn]').forEach(btn => {
    btn.addEventListener('click', () => {
      _selectedOrnamentId = btn.dataset.pickOrn || '';
      renderSeasonalTreeModal();
    });
  });

  body.appendChild(stage);
  body.appendChild(info);
}

function renderQuestsTab(body, st, ev, dict) {
  const nowMs = raidNowMs();
  const unlockedDay = getUnlockedEventDay(ev, nowMs);
  const cos = readCosmeticsState();
  const garlandStatus = getGarlandZoneStatus(ev);

  // Progressive Hangar Illumination quests (no day-lock; bulbs ignite smoothly with progress)
  const gSection = document.createElement('div');
  gSection.className = 'seasonal-garland-section';
  gSection.innerHTML = `
    <div class="sgs-head">
      <strong>${esc(dict.garlandSectionTitle)}</strong>
      <span class="sgs-count">${garlandStatus.litZones}/${garlandStatus.totalZones}</span>
    </div>
    <p class="seasonal-tab-intro">${esc(dict.garlandSectionHint)}</p>
    <div class="seasonal-quest-list sgs-list"></div>
  `;
  const gList = gSection.querySelector('.sgs-list');
  for (const zs of garlandStatus.zones) {
    const stateText = zs.lit
      ? dict.garlandStateLit
      : (zs.pct > 0 ? fmt(dict.garlandStatePartial, { pct: zs.pct }) : dict.garlandStateIdle);
    const card = document.createElement('div');
    card.className = `seasonal-quest-card is-garland${zs.lit ? ' is-lit' : (zs.pct > 0 ? ' is-partial' : '')}`;
    card.innerHTML = `
      <div class="sq-top">
        <span class="sq-day is-garland-tag">${esc(zs.zone.icon)}</span>
        <strong class="sq-title">${esc(dict.garlandTitles[zs.id] || zs.id)}</strong>
        <span class="sq-prog">${zs.cur}/${zs.target}</span>
      </div>
      <p class="sq-desc">${esc(dict.garlandDescs[zs.id] || '')}</p>
      <div class="sq-bar is-garland-bar"><span style="width:${zs.pct}%"></span></div>
      <div class="sq-foot">
        <span class="sq-garland-state${zs.lit ? ' is-lit' : (zs.pct > 0 ? ' is-partial' : '')}">${esc(stateText)}</span>
        <span class="sq-garland-bulbs">${zs.litBulbs}/${zs.totalBulbs} 💡</span>
      </div>
    `;
    gList.appendChild(card);
  }
  body.appendChild(gSection);

  const intro = document.createElement('p');
  intro.className = 'seasonal-tab-intro';
  intro.textContent = dict.questsIntro;
  body.appendChild(intro);

  const list = document.createElement('div');
  list.className = 'seasonal-quest-list';

  for (const cfg of SEASONAL_WEEK_DAYS) {
    const locked = cfg.day > unlockedDay;
    const claimed = ev.claimedDays.includes(cfg.day);
    const done = cfg.check(ev);
    const [cur, target] = cfg.progress(ev);
    const pct = Math.round((cur / Math.max(1, target)) * 100);
    const hoursLeft = locked && ev.startedAt
      ? Math.max(1, Math.ceil(((ev.startedAt + (cfg.day - 1) * 86400000) - nowMs) / 3600000))
      : (cfg.day - 1) * 24;

    const rewards = [];
    if (cfg.rewardTrail) rewards.push(fmt(dict.rewardTrailLabel, { name: trailLabel(cfg.rewardTrail) }));
    if (cfg.bonusOrnaments) rewards.push(fmt(dict.rewardBonusOrnaments, { n: cfg.bonusOrnaments }));
    if (cfg.star) rewards.push(dict.rewardStarLabel);

    const card = document.createElement('div');
    card.className = `seasonal-quest-card${claimed ? ' is-claimed' : done && !locked ? ' is-ready' : locked ? ' is-locked' : ''}`;
    card.innerHTML = `
      <div class="sq-top">
        <span class="sq-day">${esc(fmt(dict.questDayLabel, { day: cfg.day }))}</span>
        <strong class="sq-title">${esc(dict.dayTitles[cfg.day])}</strong>
        <span class="sq-prog">${cur}/${target}</span>
      </div>
      <p class="sq-desc">${esc(dict.dayDescs[cfg.day])}</p>
      <div class="sq-bar"><span style="width:${pct}%"></span></div>
      <div class="sq-foot">
        <span class="sq-reward">${esc(rewards.join(' · '))}</span>
        <span class="sq-action"></span>
      </div>
    `;
    const act = card.querySelector('.sq-action');
    if (claimed) {
      if (cfg.rewardTrail && cos.equipped.trail !== cfg.rewardTrail) {
        const eqBtn = document.createElement('button');
        eqBtn.type = 'button';
        eqBtn.className = 'sq-btn is-equip';
        eqBtn.textContent = dict.questEquipTrail;
        eqBtn.addEventListener('click', () => { equipCosmetic('trail', cfg.rewardTrail); renderSeasonalTreeModal(); });
        act.appendChild(eqBtn);
      } else {
        act.innerHTML = `<span class="sq-done">${esc(dict.questClaimed)}</span>`;
      }
    } else if (locked) {
      act.innerHTML = `<span class="sq-lock">${esc(fmt(dict.questLockedIn, { hours: hoursLeft }))}</span>`;
    } else if (done) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sq-btn is-claim';
      btn.textContent = dict.questClaim;
      btn.addEventListener('click', () => {
        const res = claimSeasonalDayQuest(cfg.day);
        if (res.ok && res.trail) equipCosmetic('trail', res.trail);
        renderSeasonalGarageBanner();
        renderSeasonalTreeModal();
      });
      act.appendChild(btn);
    }
    list.appendChild(card);
  }
  body.appendChild(list);

  // Backup ornament milestones
  const msBox = document.createElement('div');
  msBox.className = 'seasonal-milestones';
  msBox.innerHTML = `<div class="sm-title">${esc(dict.questMilestonesTitle)}</div><div class="sm-grid"></div>`;
  const msGrid = msBox.querySelector('.sm-grid');
  for (const ms of TREE_MILESTONES) {
    const unlocked = ev.items.length >= ms.count;
    const claimed = ev.claimedMilestones.includes(ms.count) || cos.unlocked.includes(ms.trail);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `sm-chip${claimed ? ' is-claimed' : unlocked ? ' is-ready' : ''}`;
    btn.disabled = !unlocked || claimed;
    btn.innerHTML = `<b>${esc(fmt(dict.questMilestoneText, { count: ms.count }))}</b><span>${esc(trailLabel(ms.trail))}</span>`;
    if (unlocked && !claimed) {
      btn.addEventListener('click', () => {
        const res = claimTreeMilestone(ms.count);
        if (res.ok && res.trail) equipCosmetic('trail', res.trail);
        renderSeasonalGarageBanner();
        renderSeasonalTreeModal();
      });
    }
    msGrid.appendChild(btn);
  }
  body.appendChild(msBox);
}

function renderFortunesTab(body, st, dict) {
  const f = st.fortunes;
  const wrap = document.createElement('div');
  wrap.className = 'seasonal-fortunes-wrap';
  const discoveredCount = f.openedIds.filter(id => AUTHORED_FORTUNE_QUOTES.some(q => q.id === id)).length;
  const allQuotesDiscovered = discoveredCount >= AUTHORED_FORTUNE_QUOTES.length;
  wrap.innerHTML = `
    <p class="seasonal-tab-intro">${esc(dict.fortunesIntro)}</p>
    <div class="sf-stats">${esc(fmt(dict.fortunesCount, { n: f.unopened, opened: discoveredCount, total: AUTHORED_FORTUNE_QUOTES.length }))}</div>
    <button type="button" class="btn seasonal-primary-btn sf-crack-btn" id="sf-crack-btn"${f.unopened <= 0 || allQuotesDiscovered ? ' disabled' : ''}>
      ${allQuotesDiscovered ? esc(dict.fortunesComplete) : esc(f.unopened > 0 ? fmt(dict.fortunesCrackBtn, { n: f.unopened }) : dict.fortunesEmptyBtn)}
    </button>
    ${_lastCrackedQuote ? `<div class="sf-fresh-card"><span>🥠</span><div><p>${esc(isEn() ? _lastCrackedQuote.en : _lastCrackedQuote.ru)}</p>${_lastCrackedQuote.authorRu ? `<small class="sf-quote-credit">${esc(isEn() ? `${_lastCrackedQuote.authorEn} · ${_lastCrackedQuote.sourceEn}` : `${_lastCrackedQuote.authorRu} · ${_lastCrackedQuote.sourceRu}`)}</small>` : ''}</div></div>` : ''}
    <div class="sf-filter-row">
      <button type="button" class="sf-filter-btn${!_fortuneFavOnly ? ' is-active' : ''}" data-fav="0">${esc(fmt(dict.fortunesAll, { n: f.openedIds.length }))}</button>
      <button type="button" class="sf-filter-btn${_fortuneFavOnly ? ' is-active' : ''}" data-fav="1">${esc(fmt(dict.fortunesFavOnly, { n: f.favorites.length }))}</button>
    </div>
    <div class="sf-list"></div>
  `;

  wrap.querySelector('#sf-crack-btn')?.addEventListener('click', () => {
    const res = crackFortuneCookie();
    if (res.ok) {
      _lastCrackedQuote = res.quote;
      renderSeasonalGarageBanner();
      renderSeasonalTreeModal();
    }
  });
  wrap.querySelectorAll('[data-fav]').forEach(btn => {
    btn.addEventListener('click', () => {
      _fortuneFavOnly = btn.dataset.fav === '1';
      renderSeasonalTreeModal();
    });
  });

  const list = wrap.querySelector('.sf-list');
  const ids = (_fortuneFavOnly ? f.favorites : f.openedIds).slice().reverse();
  if (!ids.length) {
    list.innerHTML = `<p class="sf-empty">${esc(dict.fortunesNoneYet)}</p>`;
  } else {
    for (const id of ids) {
      const q = FORTUNE_QUOTES.find(item => item.id === id);
      if (!q) continue;
      const isFav = f.favorites.includes(id);
      const row = document.createElement('div');
      row.className = 'sf-quote-row';
      row.innerHTML = `
        <div class="sf-quote-copy"><p>${esc(isEn() ? q.en : q.ru)}</p>
        ${q.authorRu ? `<small class="sf-quote-credit">${esc(isEn() ? `${q.authorEn} · ${q.sourceEn}` : `${q.authorRu} · ${q.sourceRu}`)}</small>` : ''}</div>
        <button type="button" class="sf-fav-btn${isFav ? ' is-fav' : ''}" aria-label="Favorite">${isFav ? '★' : '☆'}</button>
      `;
      row.querySelector('.sf-fav-btn')?.addEventListener('click', () => {
        toggleFavoriteFortune(id);
        renderSeasonalTreeModal();
      });
      list.appendChild(row);
    }
  }
  body.appendChild(wrap);
}

// Debug-only seeding for the panel sliders (mirrors the Valentine/spring
// contract): ornaments truncates the owned list to a catalog prefix,
// garlands sets the stats that light the first N hangar zones. Partial
// patches leave the other half untouched; the treeRetire record (the
// souvenir pick) is never rewritten by seeding.
const DEV_TREE_GARLAND_MAX_CHAIN = [0, 6, 8, 8, 8, 10, 12];

// The tree pack window, mirroring the other holidays' mayRequestPack: the
// slider may move from the pack preload (2026-11-24) until the eviction
// (2027-02-01); the event itself still sleeps until Dec 1 by the start gate.
function isTreePackWindow(nowMs = raidNowMs()) {
  return nowMs >= treeSeasonDates(treeSeasonYearAt(nowMs)).downloadAt && !isTreeEventOver(nowMs);
}

function treeLitGarlandZones(ev) {
  return HANGAR_GARLAND_ZONES.filter(zone => zone.check(ev)).length;
}

export function applyDevTreeProgress({ ornaments, garlands } = {}) {
  if (!isDevToolsEnabled()) return { ok: false, reason: 'dev_disabled' };
  if (!isTreePackWindow()) return { ok: false, reason: 'not_in_window' };
  const st = readSeasonalState();
  const ev = getActiveTreeEvent(st);
  if (ornaments !== undefined) {
    const want = Math.max(0, Math.min(TREE_ORNAMENTS.length, Math.trunc(Number(ornaments) || 0)));
    ev.items = TREE_ORNAMENTS.slice(0, want).map(o => o.id);
    ev.stage = want > 0 ? 'active' : 'none';
    if (want > 0 && !Number.isFinite(Number(ev.startedAt))) ev.startedAt = raidNowMs();
    if (want === 0) ev.startedAt = 0;
  }
  if (garlands !== undefined) {
    const wantZones = Math.max(0, Math.min(HANGAR_GARLAND_ZONES.length, Math.trunc(Number(garlands) || 0)));
    if (!ev.stats || typeof ev.stats !== 'object') {
      ev.stats = { specialsKilled: 0, maxChain: 0, chains5Plus: 0, tilesCleared: 0, regionsVisited: [] };
    }
    ev.stats.maxChain = DEV_TREE_GARLAND_MAX_CHAIN[wantZones];
    ev.stats.chains5Plus = wantZones >= 3 ? 10 : 0;
    ev.stats.tilesCleared = wantZones >= 4 ? 120 : 0;
  }
  writeSeasonalState(st);
  applySeasonalTreeToDom(st);
  applyFestiveGearToDom(st);
  renderSeasonalGarageBanner();
  if (_seasonalModalOpen) renderSeasonalTreeModal();
  return { ok: true, ornaments: ev.items.length, garlands: treeLitGarlandZones(ev) };
}

export function readDevTreeProgress() {
  const ev = getActiveTreeEvent(readSeasonalState());
  return {
    pack: getTreePackStatus().state,
    ornaments: ev.items.length,
    garlands: treeLitGarlandZones(ev),
    inWindow: isTreePackWindow(),
  };
}

export function initSeasonalEvent() {
  initTreePackLoader();
  if (typeof window !== 'undefined' && !window.__RAID_TREE_PACK_UI_BOUND__) {
    window.__RAID_TREE_PACK_UI_BOUND__ = true;
    window.addEventListener('raid:tree-pack-status', () => {
      syncGarageTreeBackgroundVar();
      applySeasonalTreeToDom();
      applyFestiveGearToDom();
      renderSeasonalGarageBanner();
      if (_seasonalModalOpen) renderSeasonalTreeModal();
    });
  }
  const modal = el('seasonal-modal');
  if (modal && !modal.dataset.bound) {
    modal.dataset.bound = '1';
    el('seasonal-close')?.addEventListener('click', () => closeSeasonalModal());
    modal.addEventListener('click', e => {
      if (e.target === modal) closeSeasonalModal();
    });
    el('seasonal-tabs')?.querySelectorAll('[data-seasonal-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        _seasonalTab = btn.dataset.seasonalTab || 'tree';
        renderSeasonalTreeModal();
      });
    });
  }
  // Празднование кончилось — ёлка уходит в архив сама, до первой отрисовки.
  maybeAutoRetireTree();
  applySeasonalTreeToDom();
  applyFestiveGearToDom();
  renderSeasonalGarageBanner();
}

export function refreshSeasonalUiForLanguage() {
  renderSeasonalGarageBanner();
  if (_seasonalModalOpen) renderSeasonalTreeModal();
}
