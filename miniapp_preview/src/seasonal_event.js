// miniapp_preview/src/seasonal_event.js
// Seasonal hangar installation & event engine (New Year Tree -> reusable for other holidays + off-season Fortune Cookies).
import { profileStorage } from './profile_visuals.js';
import { isEn } from './i18n.js';
import { el } from './state_storage.js';
import { COSMETIC_TRAILS, equipCosmetic, readCosmeticsState, unlockCosmeticId } from './advent_cosmetics.js';
import { CLASSES, CLASS_BY_ID, isClassUnlocked, pilotArtPath, pilotArtSlug } from './config_data.js';
import { februaryDates, recordValentineChain } from '../holiday_foundation/valentine.mjs';
import { VALENTINE_CYCLE_YEAR } from './valentine_pack.mjs';
import { isValentineEventWindow } from './valentine_event.js';
import { TREE_SOUVENIR_BACKUP_KEY, TREE_TRAIL_IDS, mergeTreeSouvenirs, sanitizeTreeSouvenir } from '../holiday_foundation/tree_souvenir.mjs';

// The 2026 New Year tree retires for every client at the confirmed UTC cutoff.
// Keep the gate in this seasonal module so visuals, drops, gear and music share
// one boundary without adding work to the combat loop.
export function isWinterRetired(nowMs = Date.now()) {
  return nowMs >= februaryDates(VALENTINE_CYCLE_YEAR).downloadAt;
}

export const SEASONAL_STORAGE_KEY = 'raid:seasonal';
export const ACTIVE_SEASON_ID = '2026_new_year';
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
let _treeRetirementTimer = 0;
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
  const map = typeof window !== 'undefined' ? window.RAID_ORNAMENT_ART : null;
  if (map && typeof map[id] === 'string' && map[id]) return map[id];
  return `miniapp_preview/assets/ornaments/${id}.webp`;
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
  if (typeof window !== 'undefined' && typeof window.RAID_GARAGE_TREE_ART === 'string' && window.RAID_GARAGE_TREE_ART) {
    return window.RAID_GARAGE_TREE_ART;
  }
  return 'miniapp_preview/assets/mech_garage_tree_bg.webp';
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

// Off-season & post-event Fortune Cookies (84 curated aphorisms in RU + EN, zero external runtime fetches).
export const FORTUNE_QUOTES = [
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
  fortunesIntro: 'Рунные печеньки судьбы открываются, когда все игрушки события собраны или между сезонами — разламывай их ради метких афоризмов и сохраняй лучшие в Избранное.',
  fortunesCount: 'Нераскрытых печенек: {n} · Открыто цитат: {opened}/{total}',
  fortunesCrackBtn: '🥠 Разломить печеньку ({n})',
  fortunesEmptyBtn: 'Выбей печеньку с особого врага в бою',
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
  fortunesIntro: 'Rune Fortune Cookies unlock once every event ornament is collected or between seasons — crack them open for sharp aphorisms and star your favorites.',
  fortunesCount: 'Unopened cookies: {n} · Discovered: {opened}/{total}',
  fortunesCrackBtn: '🥠 Crack a Cookie ({n})',
  fortunesEmptyBtn: 'Defeat special enemies in combat for cookies',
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
    events: { [ACTIVE_SEASON_ID]: defaultEventEntry() },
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
      ...(sanitizeTreeSouvenir(ev.treeSouvenir) ? { treeSouvenir: sanitizeTreeSouvenir(ev.treeSouvenir) } : {}),
    };
  }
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

// An old build can rewrite the seasonal blob without knowing this field.
// Keep a profile-scoped backup, just as the independent Advent wardrobe does.
function readTreeSouvenirBackup() {
  try { return sanitizeTreeSouvenir(JSON.parse(profileStorage.getItem(TREE_SOUVENIR_BACKUP_KEY) || 'null')); }
  catch (ignored) { return null; }
}
function retainTreeSouvenirBackup(state) {
  const ev = state.events[ACTIVE_SEASON_ID];
  const souvenir = mergeTreeSouvenirs(ev.treeSouvenir, readTreeSouvenirBackup());
  if (souvenir) ev.treeSouvenir = souvenir;
  return souvenir;
}

export function readSeasonalState() {
  let state;
  try {
    const raw = profileStorage.getItem(SEASONAL_STORAGE_KEY);
    state = raw ? sanitizeSeasonalState(JSON.parse(raw)) : defaultSeasonalState();
  } catch (ignored) { state = defaultSeasonalState(); }
  retainTreeSouvenirBackup(state);
  return state;
}

export function writeSeasonalState(state, { sync = true, dom = true } = {}) {
  const clean = sanitizeSeasonalState(state);
  const souvenir = retainTreeSouvenirBackup(clean);
  // The localStorage write is cheap and MUST always happen: cumulative
  // counters (e.g. stats.tilesCleared) gate garland zones and are re-read
  // from storage on the next readSeasonalState(), so skipping the persist
  // would silently discard their in-memory accumulation. DOM repaint and
  // cloud sync are the expensive parts and stay gated by the caller.
  try {
    profileStorage.setItem(SEASONAL_STORAGE_KEY, JSON.stringify(clean));
    if (souvenir) profileStorage.setItem(TREE_SOUVENIR_BACKUP_KEY, JSON.stringify(souvenir));
  } catch (ignored) {}
  if (dom) {
    applySeasonalTreeToDom(clean);
    applyFestiveGearToDom(clean);
  }
  if (sync && typeof _hooks.scheduleCloudSync === 'function') {
    _hooks.scheduleCloudSync();
  }
  return clean;
}

// The souvenir choice is offered in the live tree viewer until the cutoff;
// after the cutoff the archive is read-only.
export function getTreeSouvenir() {
  return sanitizeTreeSouvenir(readSeasonalState().events[ACTIVE_SEASON_ID]?.treeSouvenir);
}
function canChooseTreeSouvenir(nowMs = Date.now()) {
  return nowMs < februaryDates(VALENTINE_CYCLE_YEAR).downloadAt;
}
export function isTreeTrailAvailable(id, now = new Date()) {
  if (!TREE_TRAIL_IDS.includes(id) || !isWinterRetired(now.getTime())) return true;
  return getTreeSouvenir()?.id === id;
}
export function chooseTreeSouvenir(id) {
  if (!canChooseTreeSouvenir() || !TREE_TRAIL_IDS.includes(id)
      || !readCosmeticsState().unlocked.includes(id)) return false;
  try {
    const raw = profileStorage.getItem(SEASONAL_STORAGE_KEY);
    const saved = raw ? JSON.parse(raw) : defaultSeasonalState();
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return false;
    const state = sanitizeSeasonalState(saved), event = state.events[ACTIVE_SEASON_ID];
    if (retainTreeSouvenirBackup(state)) return false;
    event.treeSouvenir = { id, chosenAt: Date.now() };
    const serialized = JSON.stringify(sanitizeSeasonalState(state));
    profileStorage.setItem(SEASONAL_STORAGE_KEY, serialized);
    if (profileStorage.getItem(SEASONAL_STORAGE_KEY) !== serialized) return false;
    try { profileStorage.setItem(TREE_SOUVENIR_BACKUP_KEY, JSON.stringify(event.treeSouvenir)); } catch (ignored) {}
    _hooks.scheduleCloudSync?.();
    return true;
  } catch (ignored) { return false; }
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
  if (isWinterRetired()) return false;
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
  const versioned = typeof window !== 'undefined' ? window.RAID_FESTIVE_PILOT_ART?.[slug] : null;
  return versioned || pilotArtPath(race, 'festive');
}

export function hasMechCardGarland(classId, state = null) {
  if (isWinterRetired()) return false;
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
  return '<img class="mech-garland-strip" src="__RAID_FESTIVE_GARLAND__" alt="" aria-hidden="true">';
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
  if (!st.events[ACTIVE_SEASON_ID]) st.events[ACTIVE_SEASON_ID] = defaultEventEntry();
  return st.events[ACTIVE_SEASON_ID];
}

export function countUniqueRegions(ev) {
  const regs = new Set((ev?.stats?.regionsVisited || []).filter(Boolean));
  for (const id of (ev?.items || [])) {
    const o = TREE_ORNAMENT_BY_ID[id];
    if (o) regs.add(o.region);
  }
  return regs.size;
}

export function getUnlockedEventDay(ev, nowMs = Date.now()) {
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
    const souvenir = mergeTreeSouvenirs(l.treeSouvenir, r.treeSouvenir);
    if (souvenir && JSON.stringify(souvenir) !== JSON.stringify(l.treeSouvenir)) { l.treeSouvenir = souvenir; changed = true; }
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
  return kind === 'hat' ? '__RAID_FESTIVE_HAT__' : '__RAID_FESTIVE_GARLAND__';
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
  if (isWinterRetired()) return null;
  const reg = ['fire', 'air', 'earth', 'water'].includes(region) ? region : 'earth';
  const st = readSeasonalState();
  const ev = getActiveTreeEvent(st);
  const dict = sDict();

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

  // Ornaments and festive gear share one cap and cooldown: at most three
  // physical drops per raid, with seven full special kills between spawns.
  let runDropCount = 0;
  let killsSinceRunDrop = 8;
  if (runState) {
    runDropCount = Math.max(0, Math.min(3, Math.floor(Number(runState.seasonalOrnamentsDroppedThisRun) || 0)));
    killsSinceRunDrop = Math.max(0, Math.min(8, Math.floor(Number(runState.seasonalOrnamentKillsSinceDrop) || 0)));
    killsSinceRunDrop = Math.min(8, killsSinceRunDrop + 1);
    runState.seasonalOrnamentKillsSinceDrop = killsSinceRunDrop;
  }
  const canDrop = canSpawn && (!runState || runDropCount < 3 && killsSinceRunDrop >= 8);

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
    } else if (rng() < dropChance) {
      ev.dupes = (ev.dupes || 0) + 1;
      st.fortunes.unopened = Math.min(500, (st.fortunes.unopened || 0) + 1);
      droppedCookie = true;
    }
  }

  // Pending gear is still missing until tapped, so cookies cannot overtake it.
  if (eventDoneBefore && !droppedCookie && missingGear.length === 0 && rng() < (isBoss ? 1.0 : 0.25)) {
    st.fortunes.unopened = Math.min(500, (st.fortunes.unopened || 0) + 1);
    droppedCookie = true;
  }

  if ((boardItem || boardGear) && runState) {
    runState.seasonalOrnamentsDroppedThisRun = runDropCount + 1;
    runState.seasonalOrnamentKillsSinceDrop = 0;
  }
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
    showSeasonalCombatToast(dict.toastFortune);
    return { kind: 'fortune', item: null, cookie: true, toast: dict.toastFortune };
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

export function isSeasonalEventComplete(ev) {
  return !!ev && ev.stage === 'active' && Array.isArray(ev.items) && ev.items.length >= TREE_ORNAMENTS.length;
}

export function areFortunesAvailable(state = null) {
  const st = state || readSeasonalState();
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
  // Record only February's independent counters; failure to save must never
  // interrupt the already-confirmed combat chain or change the winter path.
  try {
    if (isValentineEventWindow()) {
      const result = recordValentineChain(profileStorage, { year: VALENTINE_CYCLE_YEAR, chainLength: chainLen });
      // Persist each chain locally but debounce the full profile request.
      if (result.ok && result.changed) _hooks.scheduleCloudSync?.(10_000);
    }
  } catch (ignored) {}
  if (isWinterRetired()) return false;
  const len = Math.floor(Number(chainLen) || 0);
  if (len <= 0) return false;
  const st = readSeasonalState();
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
  if (!ev.startedAt) ev.startedAt = Date.now();
  writeSeasonalState(st);
  renderSeasonalGarageBanner();
  return ev;
}

export function onSeasonalGarageEntered({ showSurprisePopup = true } = {}) {
  if (isWinterRetired()) {
    // Retire only the appearance selection, never the earned inventory.
    const equipped = readCosmeticsState().equipped.trail;
    if (equipped && !isTreeTrailAvailable(equipped)) equipCosmetic('trail', '');
    applySeasonalTreeToDom(); applyFestiveGearToDom(); renderSeasonalGarageBanner();
    if (_hooks.getMusicTheme?.() === 'newyear') {
      _hooks.setMusicTheme?.('default', { autoplay: false, enableIfMuted: false });
      _hooks.onMusicThemeChanged?.();
    }
    return false;
  }
  const st = readSeasonalState();
  const ev = getActiveTreeEvent(st);
  let activatedNow = false;
  if (ev.stage === 'surprise_pending') {
    ev.stage = 'active';
    if (!ev.startedAt) ev.startedAt = Date.now();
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
export function hasClaimableSeasonalReward(state = null, nowMs = Date.now()) {
  const st = state || readSeasonalState();
  const ev = getActiveTreeEvent(st);
  if (ev.stage !== 'active') return false;
  const unlockedDay = getUnlockedEventDay(ev, nowMs);
  for (const cfg of SEASONAL_WEEK_DAYS) {
    if (cfg.day <= unlockedDay && !ev.claimedDays.includes(cfg.day) && cfg.check(ev)) return true;
  }
  for (const ms of TREE_MILESTONES) {
    if (!ev.claimedMilestones.includes(ms.count) && ev.items.length >= ms.count) return true;
  }
  return false;
}

export function claimSeasonalDayQuest(dayNum, nowMs = Date.now()) {
  const cfg = SEASONAL_WEEK_DAYS.find(d => d.day === dayNum);
  if (!cfg) return { ok: false, reason: 'invalid' };
  const st = readSeasonalState();
  const ev = getActiveTreeEvent(st);
  if (ev.stage !== 'active') return { ok: false, reason: 'inactive' };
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
  const unseen = FORTUNE_QUOTES.filter(q => !openedSet.has(q.id));
  const pool = unseen.length ? unseen : FORTUNE_QUOTES;
  const pick = pool[Math.floor(Math.random() * pool.length)];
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
    return `<g class="tree-ornament-node${interactive ? ' is-interactive' : ''}${isSel ? ' is-selected' : ''}" data-ornament-id="${o.id}" data-region="${o.region}" transform="translate(${o.x} ${o.y})">
      <circle class="tree-ornament-glow" cx="0" cy="0" r="${glowR}" fill="${glowFill}"/>
      <image class="tree-ornament-art" href="${esc(ornamentArtUrl(o.id))}" x="-${half}" y="-${half}" width="${sz.toFixed(2)}" height="${sz.toFixed(2)}" preserveAspectRatio="xMidYMid meet" style="animation-duration:${swayDur}s;animation-delay:-${swayDelay}s"/>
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
  const showTree = !isWinterRetired() && ev.stage === 'active' && ev.keepInGarage !== false;
  if (showTree) preloadGarageTreeArt();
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
  if (isWinterRetired()) { host.hidden = true; host.replaceChildren(); return; }
  const st = readSeasonalState();
  const ev = getActiveTreeEvent(st);
  const dict = sDict();

  if (ev.stage === 'none') {
    host.hidden = true;
    host.innerHTML = '';
    return;
  }

  host.hidden = false;
  if (ev.stage === 'artifact_found') {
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
  const hasNyMusic = typeof _hooks.hasNewYearMusicTrack === 'function' ? _hooks.hasNewYearMusicTrack() : false;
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
  body.classList.remove('seasonal-archive');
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
  const dict = sDict();
  const st = readSeasonalState();
  const ev = getActiveTreeEvent(st);
  const orn = TREE_ORNAMENT_BY_ID[ev.firstArtifact] || TREE_ORNAMENTS[0];
  const ornName = dict.ornaments[orn.id] || orn.id;

  showSeasonalModalContent(dict.askModalTitle, body => {
    const card = document.createElement('div');
    card.className = 'seasonal-story-card';
    card.innerHTML = `
      <div class="seasonal-story-head">
        <img class="seasonal-ded-avatar" data-pilot-class="adventurer" src="${esc(pilotPortraitForFestiveGear('adventurer'))}" alt="" decoding="async">
        <div class="seasonal-story-meta">
          <strong>${esc(dict.askModalSpeaker)}</strong>
          <span class="seasonal-artifact-chip" style="border-color:${orn.color};color:${orn.accent}"><img class="seasonal-artifact-art" src="${esc(ornamentArtUrl(orn.id))}" alt="" decoding="async"> ${esc(ornName)}</span>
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

// Archive presentation is deliberately separate from the live tree and Advent.
// The seasonal preview client routes to it after the 1 February cutoff; this
// does not itself imply a production rollout.
export function canShowTreeArchive() {
  if (!isWinterRetired()) return false;
  const state = readSeasonalState(), ev = getActiveTreeEvent(state);
  const trails = readCosmeticsState().unlocked;
  return ev.stage !== 'none' || !!ev.firstArtifact || ev.items.length > 0
    || ev.pilotHats.length > 0 || ev.mechGarlands.length > 0 || !!ev.treeSouvenir
    || TREE_TRAIL_IDS.some(id => trails.includes(id))
    || state.fortunes.unopened > 0 || state.fortunes.openedIds.length > 0;
}

export function openSeasonalArchiveModal() {
  if (!canShowTreeArchive()) return false;
  _seasonalTab = 'archive';
  renderSeasonalTreeModal();
  return true;
}

function renderTreeSouvenirChoice(container, { archived = false } = {}) {
  const en = isEn();
  const section = document.createElement('section');
  section.className = 'tree-archive-choice';
  const heading = document.createElement('h4');
  heading.textContent = en ? 'One trail to keep' : 'Один след на память';
  section.appendChild(heading);

  const chosen = getTreeSouvenir();
  const note = document.createElement('p');
  if (chosen) {
    note.textContent = (en ? 'Selected souvenir: ' : 'Выбранный сувенир: ') + trailLabel(chosen.id);
    note.dataset.souvenirId = chosen.id;
    section.appendChild(note);
    container.appendChild(section);
    return;
  }
  if (archived || !canChooseTreeSouvenir()) {
    note.textContent = en
      ? 'No trail was selected before the tree closed.'
      : 'До снятия ёлки след-сувенир не был выбран.';
    section.appendChild(note);
    container.appendChild(section);
    return;
  }

  note.textContent = en
    ? 'Before 1 February, choose one trail you have already unlocked. This choice is final.'
    : 'До 1 февраля выбери один уже открытый след. Выбор нельзя будет изменить.';
  section.appendChild(note);
  const owned = TREE_TRAIL_IDS.filter(id => readCosmeticsState().unlocked.includes(id));
  if (!owned.length) {
    const empty = document.createElement('p');
    empty.textContent = en ? 'No tree trails unlocked yet.' : 'Открытых ёлочных следов пока нет.';
    section.appendChild(empty);
    container.appendChild(section);
    return;
  }

  const select = document.createElement('select');
  select.id = 'tree-preclose-souvenir-select';
  select.setAttribute('aria-label', en ? 'Choose a tree souvenir trail' : 'Выбрать след-сувенир ёлки');
  const placeholder = document.createElement('option');
  placeholder.value = '';
  placeholder.textContent = en ? 'Choose a trail…' : 'Выбери след…';
  select.appendChild(placeholder);
  for (const id of owned) {
    const option = document.createElement('option');
    option.value = id;
    option.textContent = trailLabel(id);
    select.appendChild(option);
  }
  const confirm = document.createElement('button');
  confirm.type = 'button';
  confirm.className = 'btn';
  confirm.id = 'tree-preclose-souvenir-confirm';
  confirm.textContent = en ? 'Keep as souvenir' : 'Оставить сувениром';
  confirm.disabled = true;
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  select.addEventListener('change', () => { confirm.disabled = !select.value; status.textContent = ''; });
  confirm.addEventListener('click', () => {
    if (chooseTreeSouvenir(select.value)) renderSeasonalTreeModal();
    else status.textContent = en ? 'Could not save the choice.' : 'Не удалось сохранить выбор.';
  });
  section.append(select, confirm, status);
  container.appendChild(section);
}

function renderSeasonalArchive(st, ev, dict) {
  const en = isEn();
  const unlocked = new Set(readCosmeticsState().unlocked);
  const owned = TREE_TRAIL_IDS.filter(id => unlocked.has(id));
  const chosen = getTreeSouvenir();
  const title = en ? 'New Year archive' : 'Новогодний архив';
  const addHeading = (body, text) => {
    const h = document.createElement('h4'); h.textContent = text; body.appendChild(h);
  };
  showSeasonalModalContent(title, body => {
    body.classList.add('seasonal-archive');
    const intro = document.createElement('p');
    intro.className = 'seasonal-tab-intro';
    intro.textContent = en
      ? 'Your winter finds are kept here. The tree and decorations are no longer displayed in the hangar.'
      : 'Зимние находки хранятся здесь. Ёлка и украшения больше не появляются в ангаре.';
    body.appendChild(intro);

    const choice = document.createElement('section');
    choice.className = 'tree-archive-choice';
    addHeading(choice, en ? 'One trail to keep' : 'Один след на память');
    const note = document.createElement('p');
    if (chosen) {
      note.textContent = (en ? 'Souvenir: ' : 'Сувенир: ') + trailLabel(chosen.id);
      note.dataset.souvenirId = chosen.id;
      choice.appendChild(note);
      if (owned.includes(chosen.id)) {
        const wear = document.createElement('button');
        wear.type = 'button'; wear.className = 'btn secondary'; wear.id = 'tree-souvenir-wear';
        wear.textContent = en ? 'Equip this trail' : 'Надеть этот след';
        wear.addEventListener('click', () => { if (equipCosmetic('trail', chosen.id)) renderSeasonalTreeModal(); });
        choice.appendChild(wear);
      } else {
        const missing = document.createElement('p');
        missing.textContent = en ? 'Sync your profile to restore this earned trail.' : 'Синхронизируй профиль, чтобы восстановить этот полученный след.';
        choice.appendChild(missing);
      }
    } else {
      note.textContent = en
        ? 'No trail was selected before the tree closed.'
        : 'До снятия ёлки след-сувенир не был выбран.';
      choice.appendChild(note);
    }
    body.appendChild(choice);

    const trails = document.createElement('section');
    trails.className = 'tree-archive-section';
    addHeading(trails, (en ? 'Trails' : 'Следы') + ` · ${owned.length}/6`);
    const trailList = document.createElement('div'); trailList.className = 'tree-archive-tags';
    for (const id of owned) {
      const tag = document.createElement('span'); tag.dataset.archiveTrail = id;
      tag.textContent = trailLabel(id) + (chosen?.id === id ? (en ? ' · souvenir' : ' · сувенир') : '');
      trailList.appendChild(tag);
    }
    if (!owned.length) trailList.textContent = en ? 'Nothing collected yet.' : 'Пока ничего не получено.';
    trails.appendChild(trailList); body.appendChild(trails);

    const ornaments = document.createElement('section'); ornaments.className = 'tree-archive-section';
    addHeading(ornaments, (en ? 'Ornaments' : 'Игрушки') + ` · ${ev.items.length}/20`);
    const grid = document.createElement('div'); grid.className = 'tree-archive-ornaments';
    for (const id of ev.items) {
      const item = document.createElement('div'); item.className = 'tree-archive-ornament'; item.dataset.archiveOrnament = id;
      item.innerHTML = `<img src="${esc(ornamentArtUrl(id))}" alt="" loading="lazy"><span>${esc(dict.ornaments[id] || id)}</span>`;
      grid.appendChild(item);
    }
    if (!ev.items.length) grid.textContent = en ? 'Nothing collected yet.' : 'Пока ничего не получено.';
    ornaments.appendChild(grid);
    if (ev.firstArtifact && !ev.items.includes(ev.firstArtifact)) {
      const found = document.createElement('p');
      found.textContent = (en ? 'First find: ' : 'Первая находка: ') + (dict.ornaments[ev.firstArtifact] || ev.firstArtifact);
      ornaments.appendChild(found);
    }
    body.appendChild(ornaments);

    const gear = document.createElement('section'); gear.className = 'tree-archive-section';
    addHeading(gear, en ? 'Pilot hats and mech garlands' : 'Шапочки пилотов и гирлянды мехов');
    const gearList = document.createElement('div'); gearList.className = 'tree-archive-tags';
    for (const [kind, ids] of [['hat', ev.pilotHats], ['garland', ev.mechGarlands]]) {
      for (const id of ids) {
        const tag = document.createElement('span'); tag.dataset.archiveGear = `${kind}:${id}`;
        tag.textContent = kind === 'hat'
          ? `🎅 ${getFestivePilotName(id, en)}`
          : `✨ ${CLASS_BY_ID[id]?.name || id}`;
        gearList.appendChild(tag);
      }
    }
    if (!gearList.childNodes.length) gearList.textContent = en ? 'Nothing collected yet.' : 'Пока ничего не получено.';
    gear.appendChild(gearList); body.appendChild(gear);

    // The retired tree topper and lighting progress are not collectible archive
    // items. Keep this archive to earned inventory, the chosen trail and other
    // collected event content only; do not render `starLit` as a souvenir.
    if (st.fortunes.unopened || st.fortunes.openedIds.length) {
      const fortunes = document.createElement('button'); fortunes.type = 'button'; fortunes.className = 'btn secondary';
      fortunes.id = 'tree-archive-fortunes'; fortunes.textContent = en ? '🥠 Fortune cookies' : '🥠 Печеньки с предсказаниями';
      fortunes.addEventListener('click', () => { _seasonalTab = 'archive_fortunes'; renderSeasonalTreeModal(); });
      body.appendChild(fortunes);
    }
  });
}

export function openSeasonalTreeModal(tab = 'tree') {
  const fortunesOpen = areFortunesAvailable();
  const allowed = fortunesOpen ? ['tree', 'quests', 'fortunes'] : ['tree', 'quests'];
  _seasonalTab = allowed.includes(tab) ? tab : 'tree';
  renderSeasonalTreeModal();
}

export function renderSeasonalTreeModal() {
  const dict = sDict();
  const st = readSeasonalState();
  const ev = getActiveTreeEvent(st);
  const fortunesOpen = areFortunesAvailable(st);
  if (!fortunesOpen && _seasonalTab === 'fortunes') _seasonalTab = 'tree';

  const tabsEl = el('seasonal-tabs');
  if (isWinterRetired()) {
    if (_seasonalTab === 'archive_fortunes') {
      showSeasonalModalContent(isEn() ? 'Fortune cookies' : 'Печеньки с предсказаниями', body => {
        const back = document.createElement('button');
        back.type = 'button'; back.className = 'btn secondary';
        back.textContent = isEn() ? '← Back to archive' : '← В архив';
        back.addEventListener('click', () => openSeasonalArchiveModal());
        body.appendChild(back);
        renderFortunesTab(body, st, dict);
      });
    } else renderSeasonalArchive(st, ev, dict);
    return;
  }
  if (_seasonalTab === 'archive' || _seasonalTab === 'archive_fortunes') _seasonalTab = 'tree';
  if (tabsEl) {
    const hasQuestDot = hasClaimableSeasonalReward(st);
    const cookieN = st.fortunes.unopened || 0;
    tabsEl.querySelectorAll('[data-seasonal-tab]').forEach(btn => {
      const t = btn.dataset.seasonalTab;
      if (t === 'fortunes') btn.hidden = !fortunesOpen;
      const active = t === _seasonalTab;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
      if (t === 'tree') btn.textContent = dict.tabTree;
      else if (t === 'quests') btn.innerHTML = `${esc(dict.tabQuests)}${hasQuestDot ? '<span class="gsb-dot inline" aria-hidden="true"></span>' : ''}`;
      else if (t === 'fortunes') btn.innerHTML = `${esc(dict.tabFortunes)}${cookieN > 0 ? `<span class="seasonal-pill">${cookieN}</span>` : ''}`;
    });
  }

  showSeasonalModalContent(dict.modalTitle, body => {
    if (_seasonalTab === 'tree') renderTreeViewerTab(body, st, ev, dict);
    else if (_seasonalTab === 'quests') renderQuestsTab(body, st, ev, dict);
    else renderFortunesTab(body, st, dict);
  }, { showTabs: true });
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
  const inspectText = selectedOrn
    ? `<div class="tree-inspect-card"><span class="tree-inspect-glyph" data-region="${selectedOrn.region}"><img class="tree-inspect-art" src="${esc(ornamentArtUrl(selectedOrn.id))}" alt="" decoding="async"></span><div><strong>${esc(dict.ornaments[selectedOrn.id] || selectedOrn.id)}</strong><small>${esc(fmt(dict.treePilotNote, { pilot: selectedOrn.pilot, region: dict.regionNames[selectedOrn.region] }))}</small></div></div>`
    : `<p class="tree-hint">${esc(dict.treeTapHint)}</p>`;

  const regionsGrid = ['fire', 'air', 'earth', 'water'].map(reg => {
    const list = TREE_ORNAMENTS.filter(o => o.region === reg);
    const have = list.filter(o => owned.has(o.id)).length;
    const pills = list.map(o => {
      const has = owned.has(o.id);
      const isSel = selectedOrn && selectedOrn.id === o.id;
      if (has) {
        return `<button type="button" class="tree-reg-dot is-owned${isSel ? ' is-selected' : ''}" data-pick-orn="${o.id}" data-region="${o.region}" title="${esc(dict.ornaments[o.id])}"><img class="tree-reg-art" src="${esc(ornamentArtUrl(o.id))}" alt="" decoding="async"></button>`;
      }
      return `<span class="tree-reg-dot" title="${esc(dict.ornaments[o.id])}">·</span>`;
    }).join('');
    return `<div class="tree-reg-row"><span>${esc(dict.regionNames[reg])} <b>${have}/5</b></span><div class="tree-reg-dots">${pills}</div></div>`;
  }).join('');

  const hasNyMusic = typeof _hooks.hasNewYearMusicTrack === 'function' ? _hooks.hasNewYearMusicTrack() : false;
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
  renderTreeSouvenirChoice(body);
}

function renderQuestsTab(body, st, ev, dict) {
  const nowMs = Date.now();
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
  wrap.innerHTML = `
    <p class="seasonal-tab-intro">${esc(dict.fortunesIntro)}</p>
    <div class="sf-stats">${esc(fmt(dict.fortunesCount, { n: f.unopened, opened: f.openedIds.length, total: FORTUNE_QUOTES.length }))}</div>
    <button type="button" class="btn seasonal-primary-btn sf-crack-btn" id="sf-crack-btn"${f.unopened <= 0 ? ' disabled' : ''}>
      ${esc(f.unopened > 0 ? fmt(dict.fortunesCrackBtn, { n: f.unopened }) : dict.fortunesEmptyBtn)}
    </button>
    ${_lastCrackedQuote ? `<div class="sf-fresh-card"><span>🥠</span><p>${esc(isEn() ? _lastCrackedQuote.en : _lastCrackedQuote.ru)}</p></div>` : ''}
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
        <p>${esc(isEn() ? q.en : q.ru)}</p>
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

function applyTreeRetirementIfDue() {
  if (!isWinterRetired()) return false;
  onSeasonalGarageEntered({ showSurprisePopup: false });
  if (_seasonalModalOpen) {
    _seasonalTab = 'archive';
    renderSeasonalTreeModal();
  }
  return true;
}

function scheduleTreeRetirement() {
  if (_treeRetirementTimer) clearTimeout(_treeRetirementTimer);
  _treeRetirementTimer = 0;
  if (applyTreeRetirementIfDue()) return;
  const deadline = februaryDates(VALENTINE_CYCLE_YEAR).downloadAt;
  const remaining = deadline - Date.now();
  if (remaining <= 0) return;
  _treeRetirementTimer = setTimeout(() => {
    _treeRetirementTimer = 0;
    if (!applyTreeRetirementIfDue()) scheduleTreeRetirement();
  }, Math.min(remaining, 2_147_000_000));
}

export function initSeasonalEvent() {
  scheduleTreeRetirement();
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
  applySeasonalTreeToDom();
  applyFestiveGearToDom();
  renderSeasonalGarageBanner();
}

export function refreshSeasonalUiForLanguage() {
  renderSeasonalGarageBanner();
  if (_seasonalModalOpen) renderSeasonalTreeModal();
}
