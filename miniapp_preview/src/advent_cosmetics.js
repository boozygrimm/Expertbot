import { CLASSES, CLASS_BY_ID, CLASS_HEAD_ART, RAID_REGIONS, classLevelOf, isClassUnlocked, levelUpClass, unlockClass } from './config_data.js';
import { isEn as isEnglish, langLocale, tData, tx } from './i18n.js';
import { profileStorage } from './profile_visuals.js';
import { readTreeRetire, isTreeTrailArchived, treeSouvenirId, TREE_TRAIL_IDS, isTreeEventOver } from './tree_retire.js';
import { S, el, syncClassAchievements } from './state_storage.js';
import { runScore } from './board_combat.js';
import { queueCapsuleReveal, setStoryEvent, maybeShowCapsuleReveal } from './story_lore.js';
import {
  ADVENT_COSMETIC_MONTHS, ADVENT_SOUVENIR_BACKUP_KEY, PREVIOUS_ADVENT_SOUVENIR_BACKUP_KEY,
  LEGACY_ADVENT_SOUVENIR_BACKUP_KEY, ADVENT_STAMP_BACKUP_KEY,
  adventClaimYear, adventCosmeticFirstMonth, adventCosmeticHasArrived, adventCosmeticSeason,
  adventRotationEligible, annualAdventBadgeYear, getAdventTransition,
  isAdventCosmeticAvailable, mergeAdventClaimTimes, mergeAdventRewardClaims, mergeAdventSouvenirBackups, mergeAdventSouvenirs, mergeAdventStamps,
  sanitizeAdventRewardClaims, sanitizeAdventSouvenirs, sanitizeAdventStamps,
} from './advent_seasons.js';
import { FIRST_RECURRING_MONTH, createRecurringAdventMonth, originalAdventRewards } from './advent_cycle.js';
import REWARD_FIXES from '../content/advent/reward_fixes.json';
import STAR_SCHEDULE_FIXES from '../content/advent/star_schedule_fixes.json';
import CLAIMED_REWARD_RECOVERY from '../content/advent/claimed_reward_recovery.json';
import { raidNow, raidNowMs } from './dev_clock.js';

export const COSMETICS_STORAGE_KEY = 'raid:cosmetics:v1';
// Earlier builds can rewrite the cosmetics blob and their v1 backup without
// recognising newer souvenirs. This profile-scoped copy preserves real choices.
export const SOUVENIR_BACKUP_STORAGE_KEY = ADVENT_SOUVENIR_BACKUP_KEY;
// v2 buckets progress per month (`events[YYYY-MM].days`) so a new month can
// never overwrite the previous one. v1 is still read and migrated.
export const ADVENT_STORAGE_KEY = 'raid:advent:v2';
export const ADVENT_LEGACY_STORAGE_KEY = 'raid:advent:v1';
export const ADVENT_TOTAL_DAYS = 25;
// Keep the whole playable archive: 1200 months covers a century while still
// bounding malformed profile data. Previously the seventeenth month was lost.
export const MAX_ADVENT_EVENTS = 1200;
// The first December ships inside the build. January–November 2027 use the
// published packs; the annual cycle from December 2027 uses bundled templates.
export const DECEMBER_MONTH_ID = '2026-12';
// Built-in months. A month pack fetched from the CDN overrides these on the fly;
// offline the app still runs on exactly this list.
export const ADVENT_MONTHS = Object.freeze([
  {
    id: DECEMBER_MONTH_ID, month: DECEMBER_MONTH_ID, season: 'winter', label: 'Адвент',
    from: '2026-12-01', to: '2026-12-31', pack: null, art: [],
  },
]);
export const DAILY_SPRINT_TARGET_TURN = 50;
export const DAILY_SPRINT_GOLD_TURN = 100;
// ★ days: the same contract, compressed — you race the clock, not the record.
export const STAR_DAY_TARGET_TURN = 30;
export const STAR_DAY_GOLD_TURN = 50;

export const COSMETIC_RIBBONS = Object.freeze({
  ribbon_frost: {
    id: 'ribbon_frost',
    colors: [[168, 244, 255], [116, 206, 255], [228, 250, 255], [136, 178, 255]],
    swatch: 'linear-gradient(90deg,#a8f4ff,#74ceff,#e4faff,#88b2ff)',
  },
  ribbon_garland: {
    id: 'ribbon_garland',
    colors: [[255, 214, 92], [255, 84, 108], [86, 236, 152], [255, 236, 148]],
    swatch: 'linear-gradient(90deg,#ffd65c,#ff546c,#56ec98,#ffec94)',
  },
  ribbon_aurora: {
    id: 'ribbon_aurora',
    colors: [[88, 248, 204], [98, 212, 255], [176, 118, 255], [122, 255, 224]],
    swatch: 'linear-gradient(90deg,#58f8cc,#62d4ff,#b076ff,#7affe0)',
  },
  ribbon_ginger_gold: {
    id: 'ribbon_ginger_gold',
    colors: [[255, 226, 128], [244, 154, 72], [255, 198, 108], [255, 242, 196]],
    swatch: 'linear-gradient(90deg,#ffe280,#f49a48,#ffc66c,#fff2c4)',
  },
  ribbon_midnight_neon: {
    id: 'ribbon_midnight_neon',
    colors: [[96, 168, 255], [154, 114, 255], [102, 242, 255], [220, 170, 255]],
    swatch: 'linear-gradient(90deg,#60a8ff,#9a72ff,#66f2ff,#dcaaff)',
  },
  ribbon_snap_star: {
    id: 'ribbon_snap_star',
    colors: [[255, 242, 166], [126, 248, 255], [255, 152, 228], [255, 216, 98]],
    swatch: 'linear-gradient(90deg,#fff2a6,#7ef8ff,#ff98e4,#ffd862)',
  },
  // Месячные паки 2027: только палитра, механика та же.
  ribbon_blizzard_drift: { id: 'ribbon_blizzard_drift', colors: [[168,214,255],[124,168,236],[226,240,255],[92,132,198]], swatch: 'linear-gradient(90deg,#a8d6ff,#7ca8ec,#b0c6f0)' },
  ribbon_magnetic_field: { id: 'ribbon_magnetic_field', colors: [[150,255,214],[96,200,255],[210,255,236],[78,150,220]], swatch: 'linear-gradient(90deg,#96ffd6,#60c8ff,#4e96dc)' },
  ribbon_aurora_shard: { id: 'ribbon_aurora_shard', colors: [[140,255,206],[150,150,255],[206,255,232],[120,110,220]], swatch: 'linear-gradient(90deg,#8cffce,#9696ff,#786ede)' },
  ribbon_diamond_dust: { id: 'ribbon_diamond_dust', colors: [[255,255,255],[196,228,255],[232,248,255],[168,206,245]], swatch: 'linear-gradient(90deg,#ffffff,#c4e4ff,#a8cef5)' },
  ribbon_whiteout: { id: 'ribbon_whiteout', colors: [[255,255,255],[226,236,246],[246,250,255],[200,214,228]], swatch: 'linear-gradient(90deg,#ffffff,#e2ecf6,#c8d6e4)' },
  ribbon_glacier_blue: { id: 'ribbon_glacier_blue', colors: [[140,224,255],[88,164,220],[214,246,255],[64,120,180]], swatch: 'linear-gradient(90deg,#8ce0ff,#58a4dc,#4078b4)' },
  ribbon_permafrost: { id: 'ribbon_permafrost', colors: [[176,206,220],[120,160,180],[226,240,248],[96,132,150]], swatch: 'linear-gradient(90deg,#b0cedc,#78a0b4,#608496)' },
  ribbon_facet_spark: { id: 'ribbon_facet_spark', colors: [[255,246,200],[160,220,255],[255,214,150],[120,190,255]], swatch: 'linear-gradient(90deg,#fff6c8,#a0dcff,#78beff)' },
  ribbon_thin_ice: { id: 'ribbon_thin_ice', colors: [[214,244,255],[150,200,220],[240,252,255],[118,168,190]], swatch: 'linear-gradient(90deg,#d6f4ff,#96c8dc,#76a8be)' },
  ribbon_meltwater: { id: 'ribbon_meltwater', colors: [[190,240,255],[120,200,220],[230,252,255],[96,170,196]], swatch: 'linear-gradient(90deg,#bef0ff,#78c8dc,#60aac4)' },
  // These replace the four trails accidentally scheduled as Advent rewards.
  ribbon_ice_cyclone: { id: 'ribbon_ice_cyclone', colors: [[188,232,255],[120,180,255],[236,250,255],[150,206,255]], swatch: 'linear-gradient(90deg,#bce8ff,#78b4ff,#96ceff)' },
  ribbon_steam_plume: { id: 'ribbon_steam_plume', colors: [[236,244,250],[180,200,214],[255,255,255],[150,176,196]], swatch: 'linear-gradient(90deg,#ecf4fa,#b4c8d6,#96b0c4)' },
  ribbon_crystal_shards: { id: 'ribbon_crystal_shards', colors: [[210,246,255],[130,206,255],[255,255,255],[170,160,255]], swatch: 'linear-gradient(90deg,#d2f6ff,#82ceff,#aaa0ff)' },
  ribbon_facet_light: { id: 'ribbon_facet_light', colors: [[255,250,220],[150,220,255],[255,200,255],[120,190,255]], swatch: 'linear-gradient(90deg,#fffadc,#96dcff,#78beff)' },
  // Spring Advent palettes: the chain effect is unchanged.
  ribbon_first_stream: { id: 'ribbon_first_stream', colors: [[109,230,241],[70,174,230],[211,251,255],[142,245,208]], swatch: 'linear-gradient(90deg,#6de6f1,#46aee6,#8ef5d0)' },
  ribbon_ice_drift: { id: 'ribbon_ice_drift', colors: [[157,220,255],[110,188,230],[239,251,255],[100,217,221]], swatch: 'linear-gradient(90deg,#9ddcff,#6ebce6,#64d9dd)' },
  ribbon_copper_thaw: { id: 'ribbon_copper_thaw', colors: [[185,237,255],[219,156,102],[255,240,206],[111,201,209]], swatch: 'linear-gradient(90deg,#b9edff,#db9c66,#6fc9d1)' },
  ribbon_snowmelt_glow: { id: 'ribbon_snowmelt_glow', colors: [[217,246,255],[255,208,141],[255,255,255],[155,216,239]], swatch: 'linear-gradient(90deg,#d9f6ff,#ffd08d,#9bd8ef)' },
  ribbon_river_pulse: { id: 'ribbon_river_pulse', colors: [[95,232,213],[61,174,206],[208,255,242],[119,196,255]], swatch: 'linear-gradient(90deg,#5fe8d5,#3daece,#77c4ff)' },
  ribbon_puddle_light: { id: 'ribbon_puddle_light', colors: [[153,217,255],[255,227,161],[200,244,255],[167,168,236]], swatch: 'linear-gradient(90deg,#99d9ff,#ffe3a1,#a7a8ec)' },
  ribbon_river_dawn: { id: 'ribbon_river_dawn', colors: [[255,193,142],[130,214,232],[255,241,198],[94,182,214]], swatch: 'linear-gradient(90deg,#ffc18e,#82d6e8,#5eb6d6)' },
  ribbon_green_pulse: { id: 'ribbon_green_pulse', colors: [[129,236,157],[67,201,143],[210,255,217],[100,189,226]], swatch: 'linear-gradient(90deg,#81ec9d,#43c98f,#64bde2)' },
  ribbon_living_coil: { id: 'ribbon_living_coil', colors: [[92,228,164],[50,159,112],[196,255,208],[197,232,137]], swatch: 'linear-gradient(90deg,#5ce4a4,#329f70,#c5e889)' },
  ribbon_morning_dew: { id: 'ribbon_morning_dew', colors: [[163,239,213],[132,207,255],[227,255,244],[96,195,199]], swatch: 'linear-gradient(90deg,#a3efd5,#84cfff,#60c3c7)' },
  ribbon_bud_spark: { id: 'ribbon_bud_spark', colors: [[190,232,120],[245,216,162],[239,255,198],[110,204,134]], swatch: 'linear-gradient(90deg,#bee878,#f5d8a2,#6ecc86)' },
  ribbon_spring_current: { id: 'ribbon_spring_current', colors: [[92,232,180],[100,196,235],[198,255,228],[168,238,131]], swatch: 'linear-gradient(90deg,#5ce8b4,#64c4eb,#a8ee83)' },
  ribbon_clear_sky: { id: 'ribbon_clear_sky', colors: [[142,213,255],[138,229,189],[236,251,255],[103,166,223]], swatch: 'linear-gradient(90deg,#8ed5ff,#8ae5bd,#67a6df)' },
  ribbon_sunlit_leaf: { id: 'ribbon_sunlit_leaf', colors: [[232,247,158],[139,220,130],[255,244,187],[180,235,152]], swatch: 'linear-gradient(90deg,#e8f79e,#8bdc82,#b4eb98)' },
  ribbon_petal_breeze: { id: 'ribbon_petal_breeze', colors: [[255,173,210],[255,217,231],[255,242,244],[184,231,192]], swatch: 'linear-gradient(90deg,#ffadd2,#ffd9e7,#b8e7c0)' },
  ribbon_blossom_surge: { id: 'ribbon_blossom_surge', colors: [[255,131,181],[255,199,119],[255,232,210],[245,145,209]], swatch: 'linear-gradient(90deg,#ff83b5,#ffc777,#f591d1)' },
  ribbon_amber_sun: { id: 'ribbon_amber_sun', colors: [[255,210,115],[242,154,84],[255,241,177],[255,185,144]], swatch: 'linear-gradient(90deg,#ffd273,#f29a54,#ffb990)' },
  ribbon_pollen_glow: { id: 'ribbon_pollen_glow', colors: [[255,228,138],[229,182,72],[255,246,195],[186,217,128]], swatch: 'linear-gradient(90deg,#ffe48a,#e5b648,#bad980)' },
  ribbon_rose_current: { id: 'ribbon_rose_current', colors: [[255,158,189],[148,220,172],[255,224,215],[217,133,177]], swatch: 'linear-gradient(90deg,#ff9ebd,#94dcac,#d985b1)' },
  ribbon_evening_gold: { id: 'ribbon_evening_gold', colors: [[255,207,133],[236,155,121],[255,232,186],[212,147,184]], swatch: 'linear-gradient(90deg,#ffcf85,#ec9b79,#d493b8)' },
  ribbon_last_spring_light: { id: 'ribbon_last_spring_light', colors: [[255,192,204],[255,216,132],[255,240,217],[232,152,189]], swatch: 'linear-gradient(90deg,#ffc0cc,#ffd884,#e898bd)' },
  // Summer and autumn Advent palettes: cosmetic only.
  ribbon_solar_wake: { id: 'ribbon_solar_wake', colors: [[255,212,121],[233,154,86],[255,243,188],[105,207,213]], swatch: 'linear-gradient(90deg,#ffd479,#e99a56,#69cfd5)' },
  ribbon_river_sun: { id: 'ribbon_river_sun', colors: [[255,211,107],[108,202,217],[255,245,197],[68,157,190]], swatch: 'linear-gradient(90deg,#ffd36b,#6ccad9,#449dbe)' },
  ribbon_mirror_path: { id: 'ribbon_mirror_path', colors: [[248,199,108],[118,201,219],[255,241,170],[89,168,199]], swatch: 'linear-gradient(90deg,#f8c76c,#76c9db,#59a8c7)' },
  ribbon_cool_breeze: { id: 'ribbon_cool_breeze', colors: [[184,232,237],[98,185,199],[229,251,244],[150,220,232]], swatch: 'linear-gradient(90deg,#b8e8ed,#62b9c7,#96dce8)' },
  ribbon_sunlit_coil: { id: 'ribbon_sunlit_coil', colors: [[255,207,105],[236,155,79],[255,242,176],[88,201,207]], swatch: 'linear-gradient(90deg,#ffcf69,#ec9b4f,#58c9cf)' },
  ribbon_blue_horizon: { id: 'ribbon_blue_horizon', colors: [[163,221,246],[92,170,213],[227,247,255],[124,218,203]], swatch: 'linear-gradient(90deg,#a3ddf6,#5caad5,#7cdacb)' },
  ribbon_summer_signal: { id: 'ribbon_summer_signal', colors: [[255,214,99],[75,203,212],[255,244,185],[133,217,232]], swatch: 'linear-gradient(90deg,#ffd663,#4bcbd4,#85d9e8)' },
  ribbon_noon_flare: { id: 'ribbon_noon_flare', colors: [[255,219,117],[239,152,78],[255,242,178],[112,184,232]], swatch: 'linear-gradient(90deg,#ffdb75,#ef984e,#70b8e8)' },
  ribbon_heatwave: { id: 'ribbon_heatwave', colors: [[255,203,96],[238,120,75],[255,240,160],[245,162,110]], swatch: 'linear-gradient(90deg,#ffcb60,#ee784b,#f5a26e)' },
  ribbon_shade_current: { id: 'ribbon_shade_current', colors: [[150,203,217],[71,126,170],[220,248,237],[104,181,182]], swatch: 'linear-gradient(90deg,#96cbd9,#477eaa,#68b5b6)' },
  ribbon_cobalt_cool: { id: 'ribbon_cobalt_cool', colors: [[133,198,255],[76,137,207],[211,241,255],[104,196,217]], swatch: 'linear-gradient(90deg,#85c6ff,#4c89cf,#68c4d9)' },
  ribbon_sunwheel_pulse: { id: 'ribbon_sunwheel_pulse', colors: [[255,218,104],[203,138,77],[255,240,168],[91,186,227]], swatch: 'linear-gradient(90deg,#ffda68,#cb8a4d,#5bbae3)' },
  ribbon_evening_vent: { id: 'ribbon_evening_vent', colors: [[161,219,249],[106,171,218],[225,248,255],[130,213,225]], swatch: 'linear-gradient(90deg,#a1dbf9,#6aabda,#82d5e1)' },
  ribbon_distant_rain: { id: 'ribbon_distant_rain', colors: [[155,183,220],[97,118,185],[220,228,255],[120,187,210]], swatch: 'linear-gradient(90deg,#9bb7dc,#6176b9,#78bbd2)' },
  ribbon_stormline: { id: 'ribbon_stormline', colors: [[137,199,246],[111,127,197],[217,239,255],[169,155,232]], swatch: 'linear-gradient(90deg,#89c7f6,#6f7fc5,#a99be8)' },
  ribbon_quick_flash: { id: 'ribbon_quick_flash', colors: [[160,220,255],[111,156,226],[229,251,255],[185,162,238]], swatch: 'linear-gradient(90deg,#a0dcff,#6f9ce2,#b9a2ee)' },
  ribbon_rain_circuit: { id: 'ribbon_rain_circuit', colors: [[117,199,237],[100,118,188],[213,236,255],[135,184,223]], swatch: 'linear-gradient(90deg,#75c7ed,#6476bc,#87b8df)' },
  ribbon_lilac_cloud: { id: 'ribbon_lilac_cloud', colors: [[201,178,239],[135,149,201],[236,226,255],[156,189,223]], swatch: 'linear-gradient(90deg,#c9b2ef,#8795c9,#9cbddf)' },
  ribbon_grounded_spark: { id: 'ribbon_grounded_spark', colors: [[138,213,237],[121,125,212],[226,245,255],[181,162,232]], swatch: 'linear-gradient(90deg,#8ad5ed,#797dd4,#b5a2e8)' },
  ribbon_rainbow_trace: { id: 'ribbon_rainbow_trace', colors: [[243,184,217],[164,216,242],[252,236,199],[176,217,195]], swatch: 'linear-gradient(90deg,#f3b8d9,#a4d8f2,#b0d9c3)' },
  ribbon_last_thunder: { id: 'ribbon_last_thunder', colors: [[167,184,229],[119,113,187],[230,230,255],[129,197,231]], swatch: 'linear-gradient(90deg,#a7b8e5,#7771bb,#81c5e7)' },
  ribbon_amber_path: { id: 'ribbon_amber_path', colors: [[249,197,105],[196,122,63],[255,233,173],[232,145,76]], swatch: 'linear-gradient(90deg,#f9c569,#c47a3f,#e8914c)' },
  ribbon_golden_gust: { id: 'ribbon_golden_gust', colors: [[255,209,122],[228,151,69],[255,241,182],[186,112,69]], swatch: 'linear-gradient(90deg,#ffd17a,#e49745,#ba7045)' },
  ribbon_leaf_signal: { id: 'ribbon_leaf_signal', colors: [[244,196,129],[154,103,76],[251,227,182],[232,150,88]], swatch: 'linear-gradient(90deg,#f4c481,#9a674c,#e89658)' },
  ribbon_copper_canopy: { id: 'ribbon_copper_canopy', colors: [[220,161,108],[169,103,71],[255,224,166],[225,182,109]], swatch: 'linear-gradient(90deg,#dca16c,#a96747,#e1b66d)' },
  ribbon_september_sky: { id: 'ribbon_september_sky', colors: [[164,204,232],[229,170,96],[234,246,255],[195,121,77]], swatch: 'linear-gradient(90deg,#a4cce8,#e5aa60,#c3794d)' },
  ribbon_maple_pulse: { id: 'ribbon_maple_pulse', colors: [[255,193,95],[188,111,57],[255,229,163],[220,138,75]], swatch: 'linear-gradient(90deg,#ffc15f,#bc6f39,#dc8a4b)' },
  ribbon_evening_leaves: { id: 'ribbon_evening_leaves', colors: [[232,175,117],[167,102,83],[255,226,180],[206,132,101]], swatch: 'linear-gradient(90deg,#e8af75,#a76653,#ce8465)' },
  ribbon_fog_lane: { id: 'ribbon_fog_lane', colors: [[173,200,207],[108,141,153],[225,238,238],[208,163,102]], swatch: 'linear-gradient(90deg,#adc8cf,#6c8d99,#d0a366)' },
  ribbon_lantern_flicker: { id: 'ribbon_lantern_flicker', colors: [[240,188,117],[135,110,100],[255,231,170],[157,183,186]], swatch: 'linear-gradient(90deg,#f0bc75,#876e64,#9db7ba)' },
  ribbon_mist_coil: { id: 'ribbon_mist_coil', colors: [[149,197,203],[98,137,147],[214,233,227],[217,168,112]], swatch: 'linear-gradient(90deg,#95c5cb,#628993,#d9a870)' },
  ribbon_amber_haze: { id: 'ribbon_amber_haze', colors: [[236,193,127],[184,132,85],[252,228,182],[140,171,176]], swatch: 'linear-gradient(90deg,#ecc17f,#b88455,#8cabb0)' },
  ribbon_beacon_glow: { id: 'ribbon_beacon_glow', colors: [[249,204,120],[168,117,79],[255,237,184],[142,185,189]], swatch: 'linear-gradient(90deg,#f9cc78,#a8754f,#8eb9bd)' },
  ribbon_slate_twilight: { id: 'ribbon_slate_twilight', colors: [[158,179,203],[94,113,140],[220,229,237],[190,161,124]], swatch: 'linear-gradient(90deg,#9eb3cb,#5e718c,#bea17c)' },
  ribbon_clear_signal: { id: 'ribbon_clear_signal', colors: [[167,217,214],[112,153,157],[233,248,236],[234,196,137]], swatch: 'linear-gradient(90deg,#a7d9d6,#70999d,#eac489)' },
  ribbon_frost_breath: { id: 'ribbon_frost_breath', colors: [[182,226,241],[197,149,108],[242,252,255],[121,185,215]], swatch: 'linear-gradient(90deg,#b6e2f1,#c5956c,#79b9d7)' },
  ribbon_bright_rime: { id: 'ribbon_bright_rime', colors: [[210,239,248],[156,196,223],[255,255,255],[219,172,134]], swatch: 'linear-gradient(90deg,#d2eff8,#9cc4df,#dbac86)' },
  ribbon_cold_copper: { id: 'ribbon_cold_copper', colors: [[210,177,142],[130,181,207],[247,230,210],[155,217,236]], swatch: 'linear-gradient(90deg,#d2b18e,#82b5cf,#9bd9ec)' },
  ribbon_fog_to_frost: { id: 'ribbon_fog_to_frost', colors: [[194,225,229],[136,183,199],[233,248,246],[218,175,134]], swatch: 'linear-gradient(90deg,#c2e1e5,#88b7c7,#daaf86)' },
  ribbon_frost_signal: { id: 'ribbon_frost_signal', colors: [[166,220,243],[117,165,210],[235,248,255],[185,207,230]], swatch: 'linear-gradient(90deg,#a6dcf3,#75a5d2,#b9cfe6)' },
  ribbon_ember_ice: { id: 'ribbon_ember_ice', colors: [[241,183,124],[155,204,229],[255,232,204],[122,175,206]], swatch: 'linear-gradient(90deg,#f1b77c,#9bcce5,#7aafce)' },
  ribbon_winter_threshold: { id: 'ribbon_winter_threshold', colors: [[189,222,244],[200,151,111],[240,250,255],[136,184,220]], swatch: 'linear-gradient(90deg,#bddef4,#c8976f,#88b8dc)' },
});

// Each frame previews the real painted artwork. `artVar` points at the CSS custom
// property that build_raid_magitech.py fills with the fingerprinted WebP, so the
// Wardrobe shows the frame itself instead of a flat gradient stand-in. The
// gradient stays as the fallback tint for the swatch plate behind the art.
// Where a frame may be worn. Each surface stores its own frame id plus an
// on/off flag, so a pilot can put a different artwork in the arena and on the
// battle HUD panel — or switch a surface off.
// The Garage roster used to be a third surface. It is gone for good: the frame
// art is a 440px ornate square whose painted band is ~15% of the side, so on a
// ~150px mech tile it covered the whole card and turned to mush. Picking a frame
// for a surface nobody can see was just something to be confused by.
export const FRAME_SURFACES = Object.freeze([
  { id: 'arena', labelKey: 'wardrobeFrameOnArena', hintKey: 'wardrobeFrameOnArenaHint' },
  { id: 'hud', labelKey: 'wardrobeFrameOnHud', hintKey: 'wardrobeFrameOnHudHint' },
]);

export const COSMETIC_FRAMES = Object.freeze({
  frame_frost: { id: 'frame_frost', artVar: '--frame-art-frost', swatch: 'linear-gradient(135deg,#8ee8ff,#3577b8)' },
  frame_bronze_pine: { id: 'frame_bronze_pine', artVar: '--frame-art-bronze-pine', swatch: 'linear-gradient(135deg,#e0a958,#2d7d52)' },
  frame_polar_crystal: { id: 'frame_polar_crystal', artVar: '--frame-art-polar-crystal', swatch: 'linear-gradient(135deg,#9af5ff,#947bff)' },
  frame_solstice_crown: { id: 'frame_solstice_crown', artVar: '--frame-art-solstice-crown', swatch: 'linear-gradient(135deg,#ffe280,#ff6f8c)' },
  // Monthly Advent frames: same painted nine-slice pipeline, one new id per month.
  frame_polaris: { id: 'frame_polaris', artVar: '--frame-art-polaris', swatch: 'linear-gradient(135deg,#8fb6ff,#1b2a5e)' },
  frame_ice_facet: { id: 'frame_ice_facet', artVar: '--frame-art-ice-facet', swatch: 'linear-gradient(135deg,#cdf0ff,#3f7fb5)' },
  frame_aurora_veil: { id: 'frame_aurora_veil', artVar: '--frame-art-aurora-veil', swatch: 'linear-gradient(135deg,#6ff0c4,#8f6bff)' },
  frame_first_thaw: { id: 'frame_first_thaw', artVar: '--frame-art-first-thaw', swatch: 'linear-gradient(135deg,#a5edff,#42a6bd)' },
  frame_spring_wake: { id: 'frame_spring_wake', artVar: '--frame-art-spring-wake', swatch: 'linear-gradient(135deg,#a5efb8,#397d58)' },
  frame_may_bloom: { id: 'frame_may_bloom', artVar: '--frame-art-may-bloom', swatch: 'linear-gradient(135deg,#ffdb9a,#c46c86)' },
  frame_sunlit_route: { id: 'frame_sunlit_route', artVar: '--frame-art-sunlit-route', swatch: 'linear-gradient(135deg,#ffd878,#59c9d6)' },
  frame_sunwheel: { id: 'frame_sunwheel', artVar: '--frame-art-sunwheel', swatch: 'linear-gradient(135deg,#ffd470,#558ec1)' },
  frame_thunder_horizon: { id: 'frame_thunder_horizon', artVar: '--frame-art-thunder-horizon', swatch: 'linear-gradient(135deg,#bca1e7,#659bd4)' },
  frame_amber_leaves: { id: 'frame_amber_leaves', artVar: '--frame-art-amber-leaves', swatch: 'linear-gradient(135deg,#f4c777,#af6b39)' },
  frame_lantern_mist: { id: 'frame_lantern_mist', artVar: '--frame-art-lantern-mist', swatch: 'linear-gradient(135deg,#e2bb81,#6d9da4)' },
  frame_first_frost: { id: 'frame_first_frost', artVar: '--frame-art-first-frost', swatch: 'linear-gradient(135deg,#cce9f5,#b98363)' },
});

export const COSMETIC_BADGES = Object.freeze({
  badge_snowflake: { id: 'badge_snowflake', glyph: '❄️' },
  badge_pine: { id: 'badge_pine', glyph: '🎄' },
  badge_bell: { id: 'badge_bell', glyph: '🔔' },
  badge_snap_star: { id: 'badge_snap_star', glyph: '⭐' },
  badge_polar_flare: { id: 'badge_polar_flare', glyph: '🌌' },
  badge_north_star: { id: 'badge_north_star', glyph: '✦' },
  badge_blizzard_crown: { id: 'badge_blizzard_crown', glyph: '👑' },
  badge_february_thaw: { id: 'badge_february_thaw', glyph: '🧊' },
  badge_snow_line: { id: 'badge_snow_line', glyph: '❄️' },
  badge_facet_crown: { id: 'badge_facet_crown', glyph: '👑' },
  badge_first_drop: { id: 'badge_first_drop', glyph: '💧' },
  badge_ice_breaker: { id: 'badge_ice_breaker', glyph: '🧊' },
  badge_river_spark: { id: 'badge_river_spark', glyph: '⚡' },
  badge_open_water: { id: 'badge_open_water', glyph: '🌊' },
  badge_sprout_signal: { id: 'badge_sprout_signal', glyph: '🌱' },
  badge_twin_leaves: { id: 'badge_twin_leaves', glyph: '🍃' },
  badge_awakening: { id: 'badge_awakening', glyph: '🌿' },
  badge_green_signal: { id: 'badge_green_signal', glyph: '✨' },
  badge_first_blossom: { id: 'badge_first_blossom', glyph: '🌸' },
  badge_twin_blossoms: { id: 'badge_twin_blossoms', glyph: '🌺' },
  badge_bloom_flare: { id: 'badge_bloom_flare', glyph: '🌼' },
  badge_bloom_crown: { id: 'badge_bloom_crown', glyph: '🌻' },
  badge_sunrise_signal: { id: 'badge_sunrise_signal', glyph: '🌅' },
  badge_twin_rays: { id: 'badge_twin_rays', glyph: '☀️' },
  badge_solar_spark: { id: 'badge_solar_spark', glyph: '⚡' },
  badge_river_sun: { id: 'badge_river_sun', glyph: '🌊' },
  badge_midday_sun: { id: 'badge_midday_sun', glyph: '☀️' },
  badge_twin_gears: { id: 'badge_twin_gears', glyph: '⚙️' },
  badge_coolant_drop: { id: 'badge_coolant_drop', glyph: '💧' },
  badge_sunwheel_crown: { id: 'badge_sunwheel_crown', glyph: '🔆' },
  badge_cloudline: { id: 'badge_cloudline', glyph: '☁️' },
  badge_twin_flashes: { id: 'badge_twin_flashes', glyph: '⚡' },
  badge_rain_circuit: { id: 'badge_rain_circuit', glyph: '🌧️' },
  badge_storm_crown: { id: 'badge_storm_crown', glyph: '🌩️' },
  badge_first_leaf: { id: 'badge_first_leaf', glyph: '🍂' },
  badge_twin_leaves_autumn: { id: 'badge_twin_leaves_autumn', glyph: '🍁' },
  badge_amber_signal: { id: 'badge_amber_signal', glyph: '🟠' },
  badge_autumn_crown: { id: 'badge_autumn_crown', glyph: '🍁' },
  badge_fog_signal: { id: 'badge_fog_signal', glyph: '🌫️' },
  badge_twin_lanterns: { id: 'badge_twin_lanterns', glyph: '🏮' },
  badge_mist_beacon: { id: 'badge_mist_beacon', glyph: '🔆' },
  badge_lantern_crown: { id: 'badge_lantern_crown', glyph: '🕯️' },
  badge_first_rime: { id: 'badge_first_rime', glyph: '❄️' },
  badge_twin_crystals: { id: 'badge_twin_crystals', glyph: '💎' },
  badge_ember_frost: { id: 'badge_ember_frost', glyph: '🔥' },
  badge_frost_crown: { id: 'badge_frost_crown', glyph: '❄️' },
});

export const COSMETIC_TITLES = Object.freeze([
  'title_frost_scout',
  'title_snow_catcher',
  'title_garland_keeper',
  'title_polar_tactician',
  'title_december_vet',
  'title_snap_lord',
  // Месячные паки 2027.
  'title_polar_light',
  'title_deep_frost_scout',
  'title_ice_navigator',
  'title_snowbound',
  'title_expedition_prime',
  'title_facet_cutter',
  'title_ice_cutter',
  'title_between_seasons',
  'title_last_winter_watch',
  'title_spring_ahead',
  'title_edge_of_winter',
  'title_first_thaw',
  'title_meltwater_scout',
  'title_bridge_builder',
  'title_current_keeper',
  'title_thaw_pioneer',
  'title_first_shoot',
  'title_green_mechanic',
  'title_dew_technician',
  'title_circuit_gardener',
  'title_spring_sentinel',
  'title_first_bloom',
  'title_petal_pilot',
  'title_may_pathfinder',
  'title_summer_herald',
  'title_bloom_guardian',
  'title_sunrise_runner',
  'title_river_navigator',
  'title_sun_pathfinder',
  'title_mirror_keeper',
  'title_sunlit_scout',
  'title_noon_pilot',
  'title_shade_seeker',
  'title_coolant_tech',
  'title_sunwheel_guide',
  'title_midday_warden',
  'title_horizon_watcher',
  'title_cloud_pilot',
  'title_storm_conductor',
  'title_rain_pathfinder',
  'title_thunder_warden',
  'title_first_leaf',
  'title_amber_scout',
  'title_wind_tracker',
  'title_leaf_mapmaker',
  'title_autumn_warden',
  'title_fog_walker',
  'title_lantern_pilot',
  'title_signal_keeper',
  'title_twilight_guide',
  'title_mist_warden',
  'title_frost_runner',
  'title_copper_warmer',
  'title_rime_mechanic',
  'title_last_autumn_guard',
  'title_winter_pathfinder',
]);

// Event-ready live finger/cursor trails drawn on #board-fx-canvas while chaining tiles.
export const COSMETIC_TRAILS = Object.freeze({
  trail_sparkler: {
    id: 'trail_sparkler',
    glyph: '🎇',
    particleStyle: 'sparkler',
    colors: [[255, 232, 138], [255, 178, 72], [255, 248, 214], [255, 136, 56]],
    swatch: 'linear-gradient(90deg,#fff6d6,#ffd86a,#ff9b3d)',
  },
  trail_neon_blade: {
    id: 'trail_neon_blade',
    glyph: '⚡',
    particleStyle: 'neon',
    colors: [[82, 255, 174], [52, 236, 224], [190, 255, 224], [36, 214, 152]],
    swatch: 'linear-gradient(90deg,#28d89a,#52ffae,#74f7ff)',
  },
  trail_frost_mist: {
    id: 'trail_frost_mist',
    glyph: '❄️',
    particleStyle: 'frost',
    colors: [[168, 244, 255], [116, 206, 255], [234, 252, 255], [136, 178, 255]],
    swatch: 'linear-gradient(90deg,#e6fbff,#8be4ff,#6ca8ff)',
  },
  trail_ember_comet: {
    id: 'trail_ember_comet',
    glyph: '🔥',
    particleStyle: 'ember',
    colors: [[255, 198, 86], [255, 102, 54], [255, 236, 168], [232, 58, 62]],
    swatch: 'linear-gradient(90deg,#ffe08a,#ff7c36,#e2343c)',
  },
  trail_stardust: {
    id: 'trail_stardust',
    glyph: '✨',
    particleStyle: 'stardust',
    colors: [[204, 146, 255], [255, 218, 128], [138, 214, 255], [255, 164, 232]],
    swatch: 'linear-gradient(90deg,#b57cff,#ffd978,#7cd6ff)',
  },
  trail_firework: {
    id: 'trail_firework',
    glyph: '🌈',
    particleStyle: 'firework',
    colors: [[255, 96, 132], [255, 216, 86], [82, 244, 172], [110, 196, 255]],
    swatch: 'linear-gradient(90deg,#ff5e84,#ffd856,#52f4ac,#6ec4ff)',
  },
  // February event trails carry the mockup's SVG samples: the wardrobe and the
  // event dialog both show the actual trail instead of a bare glyph.
  trail_valentine_address: { id: 'trail_valentine_address', glyph: '💌', particleStyle: 'stardust', colors: [[255,232,217],[242,142,174],[255,200,120],[255,245,240]], swatch: 'linear-gradient(90deg,#ffe8d9,#f28eae,#ffc878)', sample: '<svg class="valentine-trail-sample" viewBox="0 0 180 56" role="img" aria-label="Кораллово-жемчужный след"><path d="M8 43 C35 43 39 14 66 18 S97 49 122 31 149 11 172 16" class="trail-path-glow" stroke="#f28eae"/><path d="M8 43 C35 43 39 14 66 18 S97 49 122 31 149 11 172 16" class="trail-path-main trail-orbit" stroke="#f28eae"/><path d="M8 43 C35 43 39 14 66 18 S97 49 122 31 149 11 172 16" class="trail-path-core trail-path-dash"/><circle cx="172" cy="16" r="4.3" fill="#fff2df" class="trail-tip"/><circle cx="172" cy="16" r="8" fill="#f29ab5" opacity=".3"/><circle cx="49" cy="23" r="2" fill="#fff0df"/><circle cx="104" cy="37" r="1.7" fill="#ffe2ed"/><circle cx="139" cy="21" r="1.5" fill="#ffe7b9"/></svg>' },
  trail_valentine_delivery: { id: 'trail_valentine_delivery', glyph: '💝', particleStyle: 'stardust', colors: [[255,183,203],[219,139,233],[255,213,159],[194,162,255]], swatch: 'linear-gradient(90deg,#ffb7cb,#db8be9,#c2a2ff)', sample: '<svg class="valentine-trail-sample" viewBox="0 0 180 56" role="img" aria-label="Двойной розово-лиловый след"><path d="M8 16 C42 17 37 43 70 41 S101 12 128 17 151 43 172 38" class="trail-path-glow" stroke="#e08be0"/><path d="M8 16 C42 17 37 43 70 41 S101 12 128 17 151 43 172 38" class="trail-path-main trail-orbit" stroke="#e08be0"/><path d="M8 16 C42 17 37 43 70 41 S101 12 128 17 151 43 172 38" class="trail-path-core trail-path-dash"/><path d="M8 24 C36 24 44 49 72 47 S105 20 132 25 154 49 172 45" fill="none" stroke="#ffd59f" stroke-width="2.4" stroke-linecap="round" opacity=".9"/><circle cx="172" cy="38" r="4" fill="#fff4e9" class="trail-tip"/><circle cx="172" cy="38" r="8" fill="#e7a4e4" opacity=".25"/><circle cx="70" cy="41" r="2.3" fill="#fff1df"/><circle cx="128" cy="17" r="2" fill="#ffe8bd"/></svg>' },
  trail_valentine_sonnet: { id: 'trail_valentine_sonnet', glyph: '✉️', particleStyle: 'stardust', colors: [[245,165,200],[213,165,255],[255,240,200],[255,158,170]], swatch: 'linear-gradient(90deg,#f5a5c8,#d5a5ff,#fff0c8,#ff9eaa)', sample: '<svg class="valentine-trail-sample" viewBox="0 0 180 56" role="img" aria-label="Опаловый розово-золотой след"><path d="M8 41 C33 39 39 14 65 16 S92 47 116 39 143 12 172 14" class="trail-path-glow" stroke="#d5a5ff"/><path d="M8 41 C33 39 39 14 65 16 S92 47 116 39 143 12 172 14" class="trail-path-main trail-orbit" stroke="#d5a5ff"/><path d="M8 41 C33 39 39 14 65 16 S92 47 116 39 143 12 172 14" class="trail-path-core trail-path-dash"/><path d="M8 46 C37 47 46 25 69 25 S96 50 121 45 149 23 172 22" fill="none" stroke="#ffcf9d" stroke-width="1.8" stroke-linecap="round" opacity=".92"/><circle cx="172" cy="14" r="4.5" fill="#fff5dc" class="trail-tip"/><circle cx="172" cy="14" r="9" fill="#f1a5cc" opacity=".28"/><path d="M50 11v8m-4-4h8M120 29v7m-3.5-3.5h7" stroke="#fff0cf" stroke-width="1.4" stroke-linecap="round" opacity=".9"/><circle cx="89" cy="20" r="1.7" fill="#fff5df"/><circle cx="140" cy="34" r="1.5" fill="#ffdbad"/></svg>' },
  spr_trail_pollen: { id: 'spr_trail_pollen', glyph: '🌼', particleStyle: 'stardust', colors: [[255,243,176],[214,232,138],[255,214,102],[240,255,210]], swatch: 'linear-gradient(90deg,#fff3b0,#d6e88a,#ffd662)', sample: '<svg class="spring-trail-sample" viewBox="0 0 180 56" role="img" aria-label="Жёлто-зелёная пыльца"><path d="M8 40 C35 40 39 15 66 19 S97 47 122 30 149 12 172 17" class="trail-path-glow" stroke="#d6e88a"/><path d="M8 40 C35 40 39 15 66 19 S97 47 122 30 149 12 172 17" class="trail-path-main trail-orbit" stroke="#e8f0a0"/><path d="M8 40 C35 40 39 15 66 19 S97 47 122 30 149 12 172 17" class="trail-path-core trail-path-dash"/><circle cx="172" cy="17" r="4.3" fill="#fffbe0" class="trail-tip"/><circle cx="172" cy="17" r="8" fill="#ffe27a" opacity=".3"/><circle cx="49" cy="22" r="2" fill="#fffff0"/><circle cx="104" cy="38" r="1.7" fill="#f4ffb8"/><circle cx="139" cy="21" r="1.5" fill="#ffeeb0"/></svg>' },
  spr_trail_petals: { id: 'spr_trail_petals', glyph: '🌸', particleStyle: 'stardust', colors: [[255,183,213],[255,240,245],[244,143,177],[255,205,226]], swatch: 'linear-gradient(90deg,#ffb7d5,#fff0f5,#f48fb1)', sample: '<svg class="spring-trail-sample" viewBox="0 0 180 56" role="img" aria-label="Розовые лепестки"><path d="M8 34 C32 18 44 44 68 36 S98 14 124 26 150 44 172 30" class="trail-path-glow" stroke="#f48fb1"/><path d="M8 34 C32 18 44 44 68 36 S98 14 124 26 150 44 172 30" class="trail-path-main trail-orbit" stroke="#ffb7d5"/><path d="M8 34 C32 18 44 44 68 36 S98 14 124 26 150 44 172 30" class="trail-path-core trail-path-dash"/><circle cx="172" cy="30" r="4.3" fill="#fff5f9" class="trail-tip"/><circle cx="172" cy="30" r="8" fill="#ffabc9" opacity=".3"/><circle cx="49" cy="27" r="2" fill="#fff0f5"/><circle cx="104" cy="23" r="1.7" fill="#ffd9e8"/><circle cx="139" cy="36" r="1.5" fill="#ffe3ee"/></svg>' },
  spr_trail_vine: { id: 'spr_trail_vine', glyph: '🌺', particleStyle: 'stardust', colors: [[255,120,150],[235,90,140],[255,170,140],[190,222,150]], swatch: 'linear-gradient(90deg,#ff7896,#eb5a8c,#ffaa8c)', sample: '<svg class="spring-trail-sample" viewBox="0 0 180 56" role="img" aria-label="Малиновая икебанная лоза"><path d="M8 30 C30 12 42 48 64 34 S92 10 118 24 148 46 172 28" class="trail-path-glow" stroke="#eb5a8c"/><path d="M8 30 C30 12 42 48 64 34 S92 10 118 24 148 46 172 28" class="trail-path-main trail-orbit" stroke="#ff7896"/><path d="M8 30 C30 12 42 48 64 34 S92 10 118 24 148 46 172 28" class="trail-path-core trail-path-dash"/><path d="M8 40 C30 26 46 52 68 44 S100 24 126 36 152 52 172 42" fill="none" stroke="#ffaa8c" stroke-width="2.2" stroke-linecap="round" opacity=".9"/><circle cx="172" cy="28" r="4.5" fill="#fff2f4" class="trail-tip"/><circle cx="172" cy="28" r="9" fill="#ff6f91" opacity=".28"/><circle cx="52" cy="24" r="2" fill="#ffeef2"/><circle cx="106" cy="21" r="1.7" fill="#ffd9de"/><circle cx="143" cy="38" r="1.5" fill="#ffe0d6"/></svg>' },
  dac_trail_smoke: { id: 'dac_trail_smoke', glyph: '💨', particleStyle: 'stardust', colors: [[200,205,210],[150,158,168],[230,233,236],[170,178,190]], swatch: 'linear-gradient(90deg,#c8cdd2,#969ea8,#e6e9ec)', sample: '<svg class="dacha-trail-sample" viewBox="0 0 180 56" role="img" aria-label="Серый дымок с мангала"><path d="M8 44 C30 44 28 30 48 32 S72 44 92 30 S124 12 148 20 166 30 172 24" class="trail-path-glow" stroke="#aab4c0"/><path d="M8 44 C30 44 28 30 48 32 S72 44 92 30 S124 12 148 20 166 30 172 24" class="trail-path-main trail-orbit" stroke="#aab4c0"/><path d="M8 44 C30 44 28 30 48 32 S72 44 92 30 S124 12 148 20 166 30 172 24" class="trail-path-core trail-path-dash"/><circle cx="172" cy="24" r="4.3" fill="#f4f6f8" class="trail-tip"/><circle cx="172" cy="24" r="8" fill="#aab4c0" opacity=".3"/><circle cx="49" cy="27" r="2" fill="#ffffff"/><circle cx="105" cy="34" r="1.7" fill="#eef1f4"/><circle cx="139" cy="21" r="1.5" fill="#dde3e9"/></svg>' },
  dac_trail_hangar: { id: 'dac_trail_hangar', glyph: '🏕️', particleStyle: 'stardust', colors: [[240,214,170],[200,160,110],[250,235,200],[220,180,130]], swatch: 'linear-gradient(90deg,#f0d6aa,#c8a06e,#faebc8)', sample: '<svg class="dacha-trail-sample" viewBox="0 0 180 56" role="img" aria-label="Тёплая ангарная пыль и дымок"><path d="M8 38 C34 38 38 16 64 20 S96 46 120 30 148 12 172 18" class="trail-path-glow" stroke="#d8a860"/><path d="M8 38 C34 38 38 16 64 20 S96 46 120 30 148 12 172 18" class="trail-path-main trail-orbit" stroke="#d8a860"/><path d="M8 38 C34 38 38 16 64 20 S96 46 120 30 148 12 172 18" class="trail-path-core trail-path-dash"/><path d="M8 44 C30 44 36 26 60 29 S92 50 116 39 146 22 172 26" fill="none" stroke="#f0d6a0" stroke-width="2.2" stroke-linecap="round" opacity=".9"/><circle cx="172" cy="18" r="4.3" fill="#fff4dc" class="trail-tip"/><circle cx="172" cy="18" r="8" fill="#e8c88a" opacity=".3"/><circle cx="52" cy="24" r="2" fill="#fff8e6"/><circle cx="104" cy="37" r="1.7" fill="#ffecc4"/><circle cx="139" cy="21" r="1.5" fill="#fff2d4"/></svg>' },
  dac_trail_sun: { id: 'dac_trail_sun', glyph: '☀️', particleStyle: 'stardust', colors: [[255,232,150],[255,190,80],[255,245,200],[255,210,110]], swatch: 'linear-gradient(90deg,#ffe896,#ffbe50,#fff5c8)', sample: '<svg class="dacha-trail-sample" viewBox="0 0 180 56" role="img" aria-label="Солнечные зайчики искусственного солнца"><path d="M8 40 C33 38 39 14 65 16 S92 47 116 39 143 12 172 14" class="trail-path-glow" stroke="#ffbe50"/><path d="M8 40 C33 38 39 14 65 16 S92 47 116 39 143 12 172 14" class="trail-path-main trail-orbit" stroke="#ffbe50"/><path d="M8 40 C33 38 39 14 65 16 S92 47 116 39 143 12 172 14" class="trail-path-core trail-path-dash"/><path d="M8 46 C30 42 38 24 62 25 S94 48 118 44 146 22 172 22" fill="none" stroke="#ffe08a" stroke-width="2" stroke-linecap="round" opacity=".92"/><circle cx="172" cy="14" r="4.5" fill="#fff7d8" class="trail-tip"/><circle cx="172" cy="14" r="9" fill="#ffd94d" opacity=".3"/><path d="M50 11v8m-4-4h8M120 29v7m-3.5-3.5h7" stroke="#ffdf8a" stroke-width="1.4" stroke-linecap="round" opacity=".9"/><circle cx="89" cy="20" r="1.7" fill="#fffbe8"/><circle cx="140" cy="34" r="1.5" fill="#fff3c0"/></svg>' },
  // Legacy IDs remain usable for anyone who already received them. They are
  // not granted by Advent or advertised as upcoming event rewards.
  trail_ice_cyclone: { id: 'trail_ice_cyclone', glyph: '☄️', particleStyle: 'frost', colors: [[188,232,255],[120,180,255],[236,250,255],[150,206,255]], swatch: 'linear-gradient(90deg,#bce8ff,#78b4ff,#96ceff)' },
  trail_steam_plume: { id: 'trail_steam_plume', glyph: '☁️', particleStyle: 'frost', colors: [[236,244,250],[180,200,214],[255,255,255],[150,176,196]], swatch: 'linear-gradient(90deg,#ecf4fa,#b4c8d6,#96b0c4)' },
  trail_crystal_shards: { id: 'trail_crystal_shards', glyph: '✧', particleStyle: 'stardust', colors: [[210,246,255],[130,206,255],[255,255,255],[170,160,255]], swatch: 'linear-gradient(90deg,#d2f6ff,#82ceff,#aaa0ff)' },
  trail_facet_light: { id: 'trail_facet_light', glyph: '💎', particleStyle: 'stardust', colors: [[255,250,220],[150,220,255],[255,200,255],[120,190,255]], swatch: 'linear-gradient(90deg,#fffadc,#96dcff,#78beff)' },
});

// 25-day Winter Advent reward schedule (all cosmetic IDs are permanent once claimed).
export const ADVENT_DAYS_CONFIG = Object.freeze([
  { day: 1, icon: '❄️', unlocks: ['snow_garage'], kind: 'snow' },
  { day: 2, icon: '🏷️', unlocks: ['title_frost_scout'], kind: 'title' },
  { day: 3, icon: '✨', unlocks: ['ribbon_frost'], kind: 'ribbon' },
  { day: 4, icon: '❄️', unlocks: ['badge_snowflake'], kind: 'badge' },
  { day: 5, icon: '🖼️', unlocks: ['frame_frost'], kind: 'frame' },
  { day: 6, icon: '🏷️', unlocks: ['title_snow_catcher'], kind: 'title' },
  { day: 7, icon: '🎁', unlocks: [], kind: 'trophy' },
  { day: 8, icon: '✨', unlocks: ['ribbon_garland'], kind: 'ribbon' },
  { day: 9, icon: '🎄', unlocks: ['badge_pine'], kind: 'badge' },
  { day: 10, icon: '🏷️', unlocks: ['title_garland_keeper'], kind: 'title' },
  { day: 11, icon: '🖼️', unlocks: ['frame_bronze_pine'], kind: 'frame' },
  { day: 12, icon: '✨', unlocks: ['ribbon_aurora'], kind: 'ribbon' },
  { day: 13, icon: '📻', unlocks: [], kind: 'lore' },
  { day: 14, icon: '🏷️', unlocks: ['title_polar_tactician'], kind: 'title' },
  { day: 15, icon: '🎁', unlocks: [], kind: 'trophy' },
  { day: 16, icon: '✨', unlocks: ['ribbon_ginger_gold'], kind: 'ribbon' },
  { day: 17, icon: '🔔', unlocks: ['badge_bell'], kind: 'badge' },
  { day: 18, icon: '🖼️', unlocks: ['frame_polar_crystal'], kind: 'frame' },
  { day: 19, icon: '📻', unlocks: [], kind: 'lore' },
  { day: 20, icon: '✨', unlocks: ['ribbon_midnight_neon'], kind: 'ribbon' },
  { day: 21, icon: '🏷️', unlocks: ['title_december_vet'], kind: 'title' },
  { day: 22, icon: '🎁', unlocks: [], kind: 'trophy' },
  { day: 23, icon: '⭐', unlocks: ['badge_snap_star'], kind: 'badge' },
  { day: 24, icon: '🖼️', unlocks: ['frame_solstice_crown'], kind: 'frame' },
  { day: 25, icon: '🌟', unlocks: ['ribbon_snap_star', 'title_snap_lord'], kind: 'legendary' },
]);

export const ADVENT_RU = Object.freeze({
  modalTitle: 'Зимний Адвент и Контракт дня',
  adventKicker: '❄️ ДЕКАБРЬ · DAILY RAID',
  starDayTitle: 'Звёздный день',
  monthPrev: 'Прошлый месяц',
  monthNext: 'Следующий месяц',
  starDayChallenges: {
    fast_boss: 'быстрый босс',
    double_boss: 'двойной босс',
    fast_double_boss: 'быстрый двойной',
  },
  wardrobeKicker: 'АНГАР · КОСМЕТИКА',
  closeAdvent: 'Закрыть Адвент',
  closeWardrobe: 'Закрыть Облик',
  tabContract: 'Адвент',
  tabDailyTop: 'Дневной Топ',
  tabWardrobe: 'Облик',
  contractBadge: 'Спринт · 100 ходов · Общий сид',
  contractTodayTitle: 'Контракт дня · {date}',
  contractDayTitle: 'День {day} из 25 · {date}',
  contractRule: 'Дойди до {target}-го хода, чтобы открыть окошко Адвента. Победа в Спринте на 100-м ходу даёт золотую звезду ★!',
  contractLoanTag: 'Мех выдан на контракт бесплатно',
  contractLaunchBtn: 'В бой (Спринт)',
  contractReplayBtn: 'Повторить за рекорд',
  contractClaimBtn: 'Забрать подарок дня #{day}',
  contractClaimedTag: 'Подарок получен',
  contractBestLine: 'Твой лучший результат: {score} очк. · Ход {turn}',
  contractNoAttempts: 'Сегодня попыток ещё не было — сид одинаковый для всех пилотов.',
  adventGridTitle: 'Календарь Адвента · {claimed}/{total}',
  adventGridHint: 'Окна текущего месяца открываются по календарю. После месяца прогресс остаётся в архиве.',
  adventFutureLocked: 'Откроется {date} (UTC).',
  adventClosed: 'Этот месяц завершён. Прогресс сохранён в архиве.',
  adventSequenceLocked: 'На догоне сначала забери награду окна {day}.',
  adventCatchup: 'Догон',
  adventTransitionHint: 'Переходная неделя до {date} включительно (UTC): догоняй последний месяц по порядку и выбери один сувенир в Облике.',
  adventCatchupButton: 'Догнать последний месяц',
  adventSouvenirButton: 'Выбрать сувенир',
  adventPendingTitle: 'Адвент — {month}',
  adventPendingKicker: 'АДВЕНТ · КАЛЕНДАРЬ',
  adventPackUnavailable: 'Данные этого месяца ещё не загружены. Подключись к сети и открой месяц снова.',
  adventRewardUpdate: 'Эта награда появится после обновления игры. Твой прогресс сохранён.',
  adventTodayNoWindow: 'Сегодня, {date}, без окна Адвента. Контракт дня и Дневной Топ продолжаются!',
  adventTodayPlay: 'Сыграть сегодняшний контракт',
  adventCapsuleTitle: 'Стазис-капсула',
  adventRotationTitle: 'Находка из архива',
  adventRotationNote: 'Вещь этого сезона, которой у тебя ещё нет. Если всё собрано — капсула.',
  adventRotationReceived: 'Из архива: {name}.',
  adventAnnualName: 'Знак Адвента {year}',
  adventAnnualHint: 'Дополнительно: уникальный знак {year}. Его можно получить только в декабрьском финале этого года.',
  adventAnnualReceived: 'Уникальный знак Адвента {year} получен!',
  cosmeticSince: 'с {year}',
  pilotProfileSummary: 'Облик пилота',
  pilotProfileEmpty: 'Пилот не выбрал значок, позывной или рамку.',
  adventDayShort: '{day} дек',
  dailyTopTodayBtn: 'Сегодня',
  dailyTopYesterdayBtn: 'Вчера',
  dailyTopEmpty: 'За эту дату в Дневном Топе пока пусто. Заверши сегодняшний Контракт дня — и займи первое место!',
  dailyTopOffline: 'Дневной Топ доступен при подключении к серверу (Telegram или вход в Настройках).',
  dailyTopLoading: 'Загружаем Дневной Топ…',
  dailyTopError: 'Не удалось загрузить Дневной Топ.',
  dailyTopUpdating: 'Дневной Топ обновляется. Попробуй открыть его чуть позже.',
  dailyTopRulesLabel: 'Условия Топа',
  dailyTopRulesOrdinary: 'Обычный контракт',
  dailyTopRulesFast: '★ Быстрый босс',
  dailyTopRulesDouble: '★★ Два босса',
  dailyTopRulesFastDouble: '★★★ Два быстрых босса',
  dailyTopRulesLast: '{rule} · последний бой',
  dailyTopRulesHint: 'Разные условия — разные Топы. Выбери правила нужного боя.',
  dailyTopRulesPrevious: 'Этот Топ для других условий; текущий контракт может отличаться.',
  wardrobeIntro: 'Награды Адвента сохраняются навсегда: носи их в свой сезон, начиная с месяца награды. В переходную неделю можно оставить одну вещь сувениром навсегда.',
  wardrobeArchived: 'Архив · вернётся с {month}',
  wardrobeTreeArchiveNote: 'Архив · вернётся со следующим декабрём',
  wardrobeSouvenirTag: 'Сувенир',
  wardrobeTreeSouvenirTitle: 'Ёлка · сувенир события',
  wardrobeTreeSouvenirEntryHint: 'Ёлка ушла в архив 1 февраля: её следы в «Облике» теперь только для просмотра. Выбери один сувенир — он останется навсегда.',
  wardrobeTreeSouvenirOpen: 'Выбрать сувенир',
  wardrobeTreeSouvenirHint: 'Выбери один открытый след сейчас или закрой окно и вернись к выбору позже. Выбор не имеет срока.',
  wardrobeTreeSouvenirPick: 'Выбрать: {name}',
  wardrobeTreeSouvenirDone: 'Выбрано: {name}. След доступен в «Облике», но не надет автоматически. Выбор окончательный.',
  wardrobeTreeSouvenirOther: '{name} · архив, только просмотр',
  wardrobeTreeSouvenirClose: 'Закрыть',
  wardrobeValentineSouvenirTitle: 'Любовь, почта и монстры · сувенир события',
  wardrobeValentineSouvenirEntryHint: 'Заработанные следы февральского ивента доступны для одноразового выбора сувенира — сейчас или позже, без срока.',
  wardrobeValentineSouvenirOpen: 'Выбрать сувенир',
  wardrobeSpringSouvenirTitle: 'Вирус икебаны · сувенир события',
  wardrobeSpringSouvenirEntryHint: 'Заработанные следы весеннего ивента ведут себя так же: выбор одного сувенира — сейчас или позже, без срока.',
  wardrobeSpringSouvenirOpen: 'Выбрать сувенир',
  wardrobeDachaSouvenirTitle: 'Дачный сезон · сувенир события',
  wardrobeDachaSouvenirEntryHint: 'Заработанные следы дачного ивента ведут себя так же: выбор одного сувенира — сейчас или позже, без срока.',
  wardrobeDachaSouvenirOpen: 'Выбрать сувенир',
  wardrobeSnowWinterHint: 'Зимой снегопад в Гараже открыт всем: включай и выключай в любой момент.',
  wardrobeSouvenirTitle: 'Сувенир сезона',
  wardrobeSouvenirOff: 'В переходную неделю можно выбрать одну заработанную вещь уходящего сезона — она останется доступной всегда.',
  wardrobeSouvenirPrompt: 'До {date} включительно (UTC) выбери одну вещь уходящего сезона. Выбор окончательный; остальные вещи вернутся в свой месяц.',
  wardrobeSouvenirEmpty: 'Сначала заработай хотя бы одну вещь этого сезона в Адвенте.',
  wardrobeSouvenirPlaceholder: 'Выбери вещь…',
  wardrobeSouvenirConfirm: 'Оставить сувенир',
  wardrobeSouvenirChosen: 'Сувенир выбран: {name}. Он доступен всегда.',
  wardrobeItemFrame: 'Рамка',
  wardrobeItemRibbon: 'Дуга',
  wardrobeItemBadge: 'Значок',
  wardrobeItemTitle: 'Позывной',
  wardrobeSnowSection: 'Атмосфера Гаража',
  wardrobeSnowLabel: 'Снегопад в Гараже',
  wardrobeSnowLocked: 'Откроется за День 1 Адвента (можно включать и выключать в любой момент).',
  wardrobeSnowHint: 'Лёгкий снег только на экране Гаража — в бою автоматически отключается.',
  winterMusicBtnLabel: 'Зимняя музыка (основная)',
  winterMusicOn: 'Вкл · Зимняя',
  winterMusicOff: 'Выкл · Обычная',
  winterMusicWardrobeHint: 'Делает зимнюю тему основной музыкой в Гараже и в бою.',
  winterMusicToastOn: '🎵 Зимняя тема установлена как основная музыка!',
  winterMusicToastOff: '🎵 Возвращена стандартная музыка RAID',
  newYearMusicBtnLabel: 'Мелодия «Колокольчики»',
  newYearMusicWardrobeHint: 'Новогодняя тема (Гараж и бой)',
  newYearMusicToastOn: '🔔 Включена новогодняя музыка с колокольчиками!',
  newYearMusicToastOff: '🎵 Возвращена стандартная музыка RAID',
  wardrobeRibbonSection: 'Энергетическая дуга цепочки',
  wardrobeTrailSection: 'След от пальца в бою',
  wardrobeFrameSection: 'Рамка Гаража и HUD',
  wardrobeTabFrames: 'Рамки',
  wardrobeTabStyle: 'Дуга и след',
  wardrobeTabProfile: 'Значки',
  wardrobeAtmosphere: 'Атмосфера Гаража',
  wardrobeFramesIntro: 'У каждой поверхности своя рамка: переключатель выключает её там, где не нужна, а ряд ниже выбирает арт.',
  wardrobeFrameOnArena: 'На арене',
  wardrobeFrameOnArenaHint: 'Живописный бордюр вокруг боевого поля.',
  wardrobeFrameOnHud: 'На панели в бою',
  wardrobeFrameOnHudHint: 'Нижняя панель с мехом и полосками.',
  wardrobeFrameNone: 'Без рамки',
  wardrobeBadgeSection: 'Значок в Топе',
  wardrobeTitleSection: 'Позывной в Топе',
  wardrobeDefault: 'Стандарт',
  wardrobeEquipped: 'Надето',
  wardrobeEquip: 'Надеть',
  wardrobeLockedAdvent: 'Адвент · {month} · день {day}',
  wardrobeLockedEvent: 'Ивент: Ёлка',
  wardrobeLockedValentine: 'Ивент: Любовь, почта и монстры',
  wardrobeLockedUnknown: 'Источник пока недоступен',
  rewardPopupTitle: 'Подарок дня #{day}',
  rewardPopupEquip: 'Надеть сразу',
  rewardPopupOk: 'Отлично!',
  trophyUnlockMsg: 'Стазис-капсула вскрыта! Открыт мех «{name}»!',
  trophyLevelMsg: 'Стазис-капсула усилила мех «{name}» до ур. {lv}!',
  trophyMaxedMsg: 'Все мехи уже на 10 уровне! Станция салютует ветерану — почётная отметка «Полный ангар» твоя.',
  gameoverDailyTitle: 'Контракт дня ({date})',
  gameoverDailyDone: 'Окошко дня #{day} выполнено! Забери подарок в Адвенте.',
  gameoverDailyGold: 'Победа в Спринте! Золотая звезда ★ за День #{day} твоя!',
  gameoverDailyNeedMore: 'До открытия окошка осталось ходов: {left} (нужен {target}-й ход). Попробуй ещё раз — сид тот же!',
  gameoverDailyWindowClosed: 'Окошко сейчас недоступно: время месяца или переходной недели закончилось.',
  gameoverDailyNoWindow: 'Забег завершён. Сегодня без окошка Адвента.',
  gameoverDailyNoWindowWon: 'Победа в Спринте! Сегодня без окошка Адвента.',
  gameoverDailyOpenBtn: 'Открыть Адвент',
  gameoverDailyRank: 'Дневной Топ: #{rank} из {total}',
  gameoverDailyLegacyRank: 'Топ прежних правил: #{rank} из {total}',
  gameoverDailyRulesUnavailable: 'Результат сохранён в игре, но Дневной Топ обновляется. Повтори контракт позже, чтобы попасть в рейтинг.',
  gameoverDailyRulesMismatch: 'Результат сохранён в игре. Подключись к сети и открой Адвент заново, чтобы обновить правила контракта.',
  ribbons: {
    ribbon_frost: 'Морозный кристалл',
    ribbon_garland: 'Праздничная гирлянда',
    ribbon_aurora: 'Северное сияние',
    ribbon_ginger_gold: 'Имбирное золото',
    ribbon_midnight_neon: 'Полуночный неон',
    ribbon_snap_star: 'Звезда Щелчка',
    // Monthly names also ship in the build so they are readable offline.
    ribbon_blizzard_drift: 'Пурга',
    ribbon_magnetic_field: 'Магнитное поле',
    ribbon_aurora_shard: 'Осколок авроры',
    ribbon_diamond_dust: 'Алмазная пыль',
    ribbon_whiteout: 'Белая мгла',
    ribbon_glacier_blue: 'Ледниковая синь',
    ribbon_permafrost: 'Мерзлота',
    ribbon_facet_spark: 'Искра граней',
    ribbon_thin_ice: 'Тонкий лёд',
    ribbon_meltwater: 'Талая вода',
    ribbon_ice_cyclone: 'Ледяной циклон',
    ribbon_steam_plume: 'Паровой шлейф',
    ribbon_crystal_shards: 'Кристаллическая шрапнель',
    ribbon_facet_light: 'Свет граней',
    ribbon_first_stream: "Первый ручей",
    ribbon_ice_drift: "Ледоход",
    ribbon_copper_thaw: "Тёплая медь",
    ribbon_snowmelt_glow: "Солнечная кромка",
    ribbon_river_pulse: "Пульс реки",
    ribbon_puddle_light: "Свет луж",
    ribbon_river_dawn: "Рассвет у реки",
    ribbon_green_pulse: "Зелёный импульс",
    ribbon_living_coil: "Живая катушка",
    ribbon_morning_dew: "Утренняя роса",
    ribbon_bud_spark: "Искра почки",
    ribbon_spring_current: "Весенний ток",
    ribbon_clear_sky: "Ясное небо",
    ribbon_sunlit_leaf: "Свет на листьях",
    ribbon_petal_breeze: "Лепестковый ветер",
    ribbon_blossom_surge: "Цветочный разряд",
    ribbon_amber_sun: "Янтарное солнце",
    ribbon_pollen_glow: "Золотая пыльца",
    ribbon_rose_current: "Розовый ток",
    ribbon_evening_gold: "Вечернее золото",
    ribbon_last_spring_light: "Последний свет весны",
    ribbon_solar_wake: "Солнечный след",
    ribbon_river_sun: "Солнце в воде",
    ribbon_mirror_path: "Зеркальная дорога",
    ribbon_cool_breeze: "Прохладный ветер",
    ribbon_sunlit_coil: "Солнечная катушка",
    ribbon_blue_horizon: "Синий горизонт",
    ribbon_summer_signal: "Сигнал лета",
    ribbon_noon_flare: "Полуденная вспышка",
    ribbon_heatwave: "Тёплая волна",
    ribbon_shade_current: "Теневой ток",
    ribbon_cobalt_cool: "Кобальтовая прохлада",
    ribbon_sunwheel_pulse: "Пульс колеса",
    ribbon_evening_vent: "Вечерний поток",
    ribbon_distant_rain: "Далёкий дождь",
    ribbon_stormline: "Линия грозы",
    ribbon_quick_flash: "Быстрая вспышка",
    ribbon_rain_circuit: "Дождевой контур",
    ribbon_lilac_cloud: "Сиреневое облако",
    ribbon_grounded_spark: "Заземлённая искра",
    ribbon_rainbow_trace: "Радужный след",
    ribbon_last_thunder: "Последний гром",
    ribbon_amber_path: "Янтарный путь",
    ribbon_golden_gust: "Золотой порыв",
    ribbon_leaf_signal: "Листовой сигнал",
    ribbon_copper_canopy: "Медные кроны",
    ribbon_september_sky: "Сентябрьское небо",
    ribbon_maple_pulse: "Кленовый пульс",
    ribbon_evening_leaves: "Вечерние листья",
    ribbon_fog_lane: "Тропа в тумане",
    ribbon_lantern_flicker: "Мерцание фонаря",
    ribbon_mist_coil: "Катушка тумана",
    ribbon_amber_haze: "Янтарная дымка",
    ribbon_beacon_glow: "Свет маяка",
    ribbon_slate_twilight: "Сланцевые сумерки",
    ribbon_clear_signal: "Чистый сигнал",
    ribbon_frost_breath: "Дыхание инея",
    ribbon_bright_rime: "Светлый иней",
    ribbon_cold_copper: "Холодная медь",
    ribbon_fog_to_frost: "От тумана к инею",
    ribbon_frost_signal: "Морозный сигнал",
    ribbon_ember_ice: "Уголёк и лёд",
    ribbon_winter_threshold: "Порог зимы",
  },
  frames: {
    frame_frost: 'Иней',
    frame_bronze_pine: 'Ёлочная бронза',
    frame_polar_crystal: 'Полярный кристалл',
    frame_solstice_crown: 'Корона Солнцестояния',
    frame_polaris: 'Полярис',
    frame_ice_facet: 'Ледяная грань',
    frame_aurora_veil: 'Занавес авроры',
    frame_first_thaw: "Первая оттепель",
    frame_spring_wake: "Пробуждение",
    frame_may_bloom: "Цветение",
    frame_sunlit_route: "Солнечный путь",
    frame_sunwheel: "Солнечное колесо",
    frame_thunder_horizon: "Грозовой горизонт",
    frame_amber_leaves: "Янтарные листья",
    frame_lantern_mist: "Огни тумана",
    frame_first_frost: "Первый иней",
  },
  badges: {
    badge_snowflake: 'Снежинка',
    badge_pine: 'Ель',
    badge_bell: 'Звон',
    badge_snap_star: 'Звезда Щелчка',
    badge_polar_flare: 'Полюс',
    badge_north_star: 'Полярная звезда',
    badge_blizzard_crown: 'Корона Пурги',
    badge_february_thaw: 'Февральская оттепель',
    badge_snow_line: 'Снеговая линия',
    badge_facet_crown: 'Огранённая корона',
    badge_first_drop: "Первая капля",
    badge_ice_breaker: "Ледокол",
    badge_river_spark: "Искра ручья",
    badge_open_water: "Открытая вода",
    badge_sprout_signal: "Росток",
    badge_twin_leaves: "Два листа",
    badge_awakening: "Пробуждение",
    badge_green_signal: "Зелёный сигнал",
    badge_first_blossom: "Первый цветок",
    badge_twin_blossoms: "Два цветка",
    badge_bloom_flare: "Вспышка цветения",
    badge_bloom_crown: "Корона цветения",
    badge_sunrise_signal: "Рассветный сигнал",
    badge_twin_rays: "Два луча",
    badge_solar_spark: "Солнечная искра",
    badge_river_sun: "Солнце у реки",
    badge_midday_sun: "Полуденное солнце",
    badge_twin_gears: "Две шестерни",
    badge_coolant_drop: "Капля охлаждения",
    badge_sunwheel_crown: "Корона колеса",
    badge_cloudline: "Край облака",
    badge_twin_flashes: "Две вспышки",
    badge_rain_circuit: "Дождевой контур",
    badge_storm_crown: "Грозовая корона",
    badge_first_leaf: "Первый лист",
    badge_twin_leaves_autumn: "Два осенних листа",
    badge_amber_signal: "Янтарный сигнал",
    badge_autumn_crown: "Осенняя корона",
    badge_fog_signal: "Сигнал в тумане",
    badge_twin_lanterns: "Два фонаря",
    badge_mist_beacon: "Туманный маяк",
    badge_lantern_crown: "Корона фонарей",
    badge_first_rime: "Первый иней",
    badge_twin_crystals: "Два кристалла",
    badge_ember_frost: "Тёплая искра",
    badge_frost_crown: "Корона инея",
  },
  titles: {
    title_frost_scout: 'Морозный разведчик',
    title_snow_catcher: 'Ловец снежинок',
    title_garland_keeper: 'Хранитель гирлянды',
    title_polar_tactician: 'Полярный тактик',
    title_december_vet: 'Ветеран декабря',
    title_snap_lord: 'Повелитель Щелчка',
    title_polar_light: 'Полярное сияние',
    title_deep_frost_scout: 'Разведчик глубин',
    title_ice_navigator: 'Ледовый штурман',
    title_snowbound: 'Скованный снегом',
    title_expedition_prime: 'Первый в походе',
    title_facet_cutter: 'Огранщик',
    title_ice_cutter: 'Ледоруб',
    title_between_seasons: 'Межсезонье',
    title_last_winter_watch: 'Последняя вахта зимы',
    title_spring_ahead: 'Весна впереди',
    title_edge_of_winter: 'Кромка зимы',
    title_first_thaw: "Первая оттепель",
    title_meltwater_scout: "Разведчик ручьёв",
    title_bridge_builder: "Наводящий мосты",
    title_current_keeper: "Хранитель течения",
    title_thaw_pioneer: "Проводник оттепели",
    title_first_shoot: "Первый росток",
    title_green_mechanic: "Зелёный механик",
    title_dew_technician: "Техник росы",
    title_circuit_gardener: "Садовник схем",
    title_spring_sentinel: "Страж пробуждения",
    title_first_bloom: "Первый цвет",
    title_petal_pilot: "Пилот лепестков",
    title_may_pathfinder: "Майский проводник",
    title_summer_herald: "Вестник лета",
    title_bloom_guardian: "Хранитель цветения",
    title_sunrise_runner: "Первый луч",
    title_river_navigator: "Речной штурман",
    title_sun_pathfinder: "Проводник солнца",
    title_mirror_keeper: "Хранитель зеркал",
    title_sunlit_scout: "Разведчик солнечного пути",
    title_noon_pilot: "Пилот полудня",
    title_shade_seeker: "Искатель тени",
    title_coolant_tech: "Техник охлаждения",
    title_sunwheel_guide: "Проводник солнечного колеса",
    title_midday_warden: "Страж полдня",
    title_horizon_watcher: "Дозорный горизонта",
    title_cloud_pilot: "Пилот облаков",
    title_storm_conductor: "Проводник грозы",
    title_rain_pathfinder: "Следопыт дождя",
    title_thunder_warden: "Страж грозы",
    title_first_leaf: "Первый лист",
    title_amber_scout: "Янтарный разведчик",
    title_wind_tracker: "Следопыт ветра",
    title_leaf_mapmaker: "Хранитель листовой карты",
    title_autumn_warden: "Страж осени",
    title_fog_walker: "Идущий сквозь туман",
    title_lantern_pilot: "Пилот фонарей",
    title_signal_keeper: "Хранитель сигнала",
    title_twilight_guide: "Сумеречный проводник",
    title_mist_warden: "Страж тумана",
    title_frost_runner: "Встречающий иней",
    title_copper_warmer: "Хранитель тёплой меди",
    title_rime_mechanic: "Механик инея",
    title_last_autumn_guard: "Дозорный конца осени",
    title_winter_pathfinder: "Проводник к зиме",
  },
  trails: {
    trail_sparkler: 'Бенгальский огонёк',
    trail_neon_blade: 'Неоновый клинок',
    trail_frost_mist: 'Морозный шлейф',
    trail_ember_comet: 'Огненная комета',
    trail_stardust: 'Звёздная пыль',
    trail_firework: 'Фейерверк',
    trail_ice_cyclone: 'Ледяной циклон',
    trail_steam_plume: 'Паровой шлейф',
    trail_crystal_shards: 'Кристаллическая шрапнель',
    trail_facet_light: 'Свет граней',
    trail_valentine_address: 'Сердце по адресу',
    trail_valentine_delivery: 'Доставлено с чувством',
    trail_valentine_sonnet: 'Письмо на одной ноте',
    spr_trail_pollen: 'Пыльца',
    spr_trail_petals: 'Лепестки по ветру',
    spr_trail_vine: 'Икебанная лоза',
    dac_trail_smoke: 'Дымок',
    dac_trail_hangar: 'Дача в ангаре',
    dac_trail_sun: 'У искусственного солнца',
  },
  days: {
    1: { title: 'Снегопад в Гараже', note: '«Опять климат-контроль в ангаре чудит — пошёл мелкий снег прямо под потолком. Зато красиво! Если надоест — выключишь тумблером в Облике.»' },
    2: { title: 'Позывной «Морозный разведчик»', note: '«Первые морозы портал переносит хуже, чем я по утрам. Держи нашивку на шлем — пусть в Топе знают, кто открывал декабрь.»' },
    3: { title: 'Дуга «Морозный кристалл»', note: '«Перемотал катушку цепочки на ледяной контур. Теперь каждая связка фишек трещит, как свежий наст под ногами.»' },
    4: { title: 'Значок Топа ❄️ Снежинка', note: '«Приклеил тебе снежинку на транспондер. Вроде мелочь, а в общем рейтинге сразу заметно своих.»' },
    5: { title: 'Рамка «Иней»', note: '«Морозный узор по контуру кабины. Механик ругался, что датчики обледенеют, но они и так на добром слове держатся.»' },
    6: { title: 'Позывной «Ловец снежинок»', note: '«Говорят, если поймать снежинку прямо во время Щелчка, следующий босс промажет. Проверил на себе — врёт народ, но звучит красиво.»' },
    7: { title: 'Стазис-капсула #1', note: '«Под сугробом у западного шлюза откопал запечатанную капсулу! Открывай — там или новый пилот, или усиление для ангара.»' },
    8: { title: 'Дуга «Праздничная гирлянда»', note: '«Намотал на энергодугу старую ёлочную гирлянду. Врагов слепит, а мне настроение поднимает. Энергосберегающая, между прочим!»' },
    9: { title: 'Значок Топа 🎄 Ель', note: '«Живую ёлку в портал тащить запретили, так что держи хотя бы голографическую напротив своего имени в рейтинге.»' },
    10: { title: 'Позывной «Хранитель гирлянды»', note: '«Десять дней декабря позади! Забирай позывной — у тебя уже больше выдержки, чем у нашего блока питания.»' },
    11: { title: 'Рамка «Ёлочная бронза»', note: '«Тёплая латунь и хвоя для HUD и Гаража. В таком мехе не стыдно и на новогодний парад выкатиться.»' },
    12: { title: 'Дуга «Северное сияние»', note: '«Экватор календаря! Поймал в ловушку кусок полярной авроры и вшил в дугу цепочек — переливается, аж глаз не оторвать.»' },
    13: { title: 'Байка Деда: Обогреватель', note: '«В 2024-м мы поставили в ангаре масляный обогреватель. Он работал ровно 4 минуты, потом его утащил Гоблин, решив, что это редкий артефакт. С тех пор греемся от реакторов.»' },
    14: { title: 'Позывной «Полярный тактик»', note: '«Холодная голова, точный расчёт цепочек на 100 ходов вперёд. Этот позывной ты честно заслужил.»' },
    15: { title: 'Стазис-капсула #2', note: '«Вторая посылка из-под завала! Пилоты шутят, что Дед Мороз просто промахнулся трубой и скинул подарки прямо в разлом.»' },
    16: { title: 'Дуга «Имбирное золото»', note: '«Тёплая янтарно-золотая дуга с искрами корицы. В ангаре от неё даже как будто пряниками запахло... или это опять проводка?»' },
    17: { title: 'Значок Топа 🔔 Звон', note: '«Колокольчик в рейтинг! Когда поднимешься на строчку выше, соперники буквально услышат, как ты их обходишь.»' },
    18: { title: 'Рамка «Полярный кристалл»', note: '«Огранённый лёд и сиреневый эфир по краям интерфейса. Выглядит дорого, весит ноль граммов.»' },
    19: { title: 'Байка Деда: Тест портала', note: '«Перед Новым годом ИИ предложил “оптимизировать праздник” и отменить мандарины ради +0,4% КПД. Мы всей базой единогласно перевели его на 5 минут в режим тостера. Больше не спорит.»' },
    20: { title: 'Дуга «Полуночный неон»', note: '«Сапфировые и неоновые нити — идеально для ночных забегов, когда до Нового года остаётся всего ничего.»' },
    21: { title: 'Позывной «Ветеран декабря»', note: '«Двадцать один контракт в кармане. Ты официально пережил больше зимних разломов, чем половина штаба.»' },
    22: { title: 'Стазис-капсула #3', note: '«Последняя праздничная капсула из запасников ангара! Забирай заслуженное усиление перед финальным рывком.»' },
    23: { title: 'Значок Топа ⭐ Звезда Щелчка', note: '«Золотая звезда для самых упорных пилотов декабря. Осталось всего два шага до главного приза!»' },
    24: { title: 'Рамка «Корона Солнцестояния»', note: '«Парадная золотисто-рубиновая отделка кабины и Гаража. Завтра финал Адвента — встречаем во всеоружии!»' },
    25: { title: 'Сет «Звезда Щелчка»', note: '«С Новым годом, командир! Ты прошёл весь Адвент. Легендарная дуга “Звезда Щелчка” и позывной “Повелитель Щелчка” — твои навсегда. Контракты дня продолжат приходить каждый день, заглядывай!»' },
  },
});

const REGION_ROTATION = ['fire', 'water', 'air', 'earth'];
const ALL_VALID_COSMETIC_IDS = new Set([
  'snow_garage',
  ...Object.keys(COSMETIC_RIBBONS),
  ...Object.keys(COSMETIC_FRAMES),
  ...Object.keys(COSMETIC_BADGES),
  ...Object.keys(COSMETIC_TRAILS),
  ...COSMETIC_TITLES,
]);

function isValidCosmeticId(id) {
  return ALL_VALID_COSMETIC_IDS.has(id) || Boolean(annualAdventBadgeYear(id));
}
function isCosmeticBadge(id) {
  return typeof id === 'string' && (Object.hasOwn(COSMETIC_BADGES, id) || Boolean(annualAdventBadgeYear(id)));
}

let ADVENT_OPEN = false;
let ADVENT_TAB = 'contract'; // Advent tabs plus a standalone 'wardrobe' screen
let ADVENT_SELECTED_DAY = 1;
let DAILY_TOP_DATE_MODE = 'today'; // 'today' | 'yesterday'
let DAILY_TOP_REQ_SEQ = 0;
let DAILY_TOP_SELECTION = null;
const DAILY_TOP_HISTORY_KEY = 'raid:dailyTopRuleHistory:v1';
const DAILY_TOP_CHALLENGES = ['', 'fast_boss', 'double_boss', 'fast_double_boss'];

// Remember the last *played* rules per profile, not merely the latest pack.
// A fight finished with earlier/offline rules can open its actual board after a restart.
function readDailyTopHistory() {
  try {
    const raw = JSON.parse(profileStorage.getItem(DAILY_TOP_HISTORY_KEY) || '{}');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    return Object.fromEntries(Object.entries(raw)
      .filter(([date, challenge]) => /^\d{4}-\d{2}-\d{2}$/.test(date) && DAILY_TOP_CHALLENGES.includes(challenge))
      .sort(([a], [b]) => a.localeCompare(b)).slice(-45));
  } catch (e) { return {}; }
}
function rememberDailyTopRule(contract) {
  const challenge = typeof contract.starChallenge === 'string' ? contract.starChallenge : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(contract.date || '') || !DAILY_TOP_CHALLENGES.includes(challenge)) return;
  const history = readDailyTopHistory();
  history[contract.date] = challenge;
  try { profileStorage.setItem(DAILY_TOP_HISTORY_KEY, JSON.stringify(history)); } catch (e) {}
  DAILY_TOP_SELECTION = { date: contract.date, challenge };
}

// Callbacks registered during init to avoid circular imports with skills_flow/cloud_api/modals_garage.
const HOOKS = {
  startDailyGame: null,
  syncCloud: null,
  submitDailyCloud: null,
  fetchDailyLeaderboard: null,
  refreshGarageCards: null,
  flash: null,
  onClose: null,
  onModalToggle: null,
  isOverlayAboveOpen: null,
  getMusicTheme: null,
  setMusicTheme: null,
  hasWinterMusicTrack: null,
  hasNewYearMusicTrack: null,
  onMusicThemeChanged: null,
  ensureMonthPack: null,
  ensureCurrentMonth: null,
  ensureWardrobePacks: null,
  isTreeReward: null,
  isValentineReward: null,
  isValentineTrailArchived: null,
  chooseTreeSouvenir: null,
  valentineSouvenirPending: null,
  openValentineSouvenir: null,
  springSouvenirPending: null,
  openSpringSouvenir: null,
  isDachaReward: null,
  isDachaTrailArchived: null,
  dachaSouvenirPending: null,
  openDachaSouvenir: null,
};

export function registerAdventHooks(hooks) {
  Object.assign(HOOKS, hooks || {});
}

export function isAdventModalOpen() {
  return ADVENT_OPEN;
}

function adventDict() {
  return tData(ADVENT_RU, 'ADVENT');
}

function fmt(template, vars) {
  let out = String(template || '');
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      out = out.replaceAll(`{${k}}`, String(v));
    }
  }
  return out;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

// --- Date & deterministic Daily Contract generator --------------------------
export function getTodayUtcDateStr(nowDate = raidNow()) {
  const y = nowDate.getUTCFullYear();
  const m = String(nowDate.getUTCMonth() + 1).padStart(2, '0');
  const d = String(nowDate.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getYesterdayUtcDateStr(nowDate = raidNow()) {
  const prev = new Date(nowDate.getTime() - 86_400_000);
  return getTodayUtcDateStr(prev);
}

export function getAdventYear(nowDate = raidNow()) {
  return nowDate.getUTCFullYear();
}

// --- Months ---------------------------------------------------------------
// A month is a window of days, not "December". Everything below derives from
// the window, so a new month is a config entry (or a fetched pack), not a code
// change.
let ADVENT_MONTHS_EXTRA = [];
const RECURRING_MONTHS = new Map();

function recurringAdventMonth(id) {
  if (!RECURRING_MONTHS.has(id)) {
    const month = createRecurringAdventMonth(id, ADVENT_DAYS_CONFIG);
    if (!month) return null;
    RECURRING_MONTHS.set(id, month);
    if (RECURRING_MONTHS.size > MAX_ADVENT_EVENTS) RECURRING_MONTHS.delete(RECURRING_MONTHS.keys().next().value);
  }
  return RECURRING_MONTHS.get(id);
}

export function getAdventMonths(referenceDate = getTodayUtcDateStr()) {
  const byId = new Map();
  for (const m of ADVENT_MONTHS) {
    byId.set(m.id, {
      ...m,
      rewards: m.rewards || (m.id === DECEMBER_MONTH_ID ? ADVENT_DAYS_CONFIG : []),
      strings: m.strings || null,
    });
  }
  for (const m of ADVENT_MONTHS_EXTRA) byId.set(m.id, m);
  // Materialise only elapsed months, bounded like the profile archive. A real
  // downloaded pack may override a template; an empty manifest placeholder
  // cannot suppress the offline cycle. A requested historical date works too.
  const match = /^(\d{4})-(0[1-9]|1[0-2])/.exec(String(referenceDate || ''));
  if (match) {
    const end = Number(match[1]) * 12 + Number(match[2]) - 1;
    const first = Number(FIRST_RECURRING_MONTH.slice(0, 4)) * 12 + 11;
    for (let index = Math.max(first, end - MAX_ADVENT_EVENTS + 1); index <= end; index++) {
      const year = Math.floor(index / 12), number = index % 12 + 1;
      const id = `${year}-${String(number).padStart(2, '0')}`;
      const existing = byId.get(id);
      if (!existing || !Array.isArray(existing.rewards) || existing.rewards.length !== ADVENT_TOTAL_DAYS) {
        byId.set(id, recurringAdventMonth(id));
      }
    }
  }
  return [...byId.values()].sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
}

export function setAdventMonthPacks(packs) {
  ADVENT_MONTHS_EXTRA = Array.isArray(packs)
    ? packs.filter(m => m && typeof m.id === 'string' && /^\d{4}-\d{2}$/.test(m.id)
      && /^\d{4}-\d{2}-\d{2}$/.test(String(m.from)) && /^\d{4}-\d{2}-\d{2}$/.test(String(m.to)))
      .slice(0, MAX_ADVENT_EVENTS)
    : [];
  // A completed gift may become actionable when its pack finishes loading.
  // Refresh the garage badge even if the calendar is not open yet.
  updateAdventGarageBadge();
  // The month the calendar is showing may have been replaced by a pack (or by
  // its absence after a failed fetch), so the selection is re-resolved.
  return getAdventMonths();
}

// Has this month arrived as content, or is it still only a manifest promise?
export function isAdventMonthLoaded(monthId, month = null) {
  const m = month || getAdventMonthById(monthId);
  return Boolean(m && Array.isArray(m.rewards) && m.rewards.length === ADVENT_TOTAL_DAYS);
}

// The month whose window contains the date. Falls back to the most recent one
// that already started, so a catch-up week and a late reader still see something
// rather than an empty calendar.
export function getAdventMonthFor(dateStr = getTodayUtcDateStr()) {
  const months = getAdventMonths(dateStr);
  const active = months.find(m => dateStr >= m.from && dateStr <= m.to);
  if (active) return active;
  const past = months.filter(m => m.to < dateStr);
  if (past.length) return past[past.length - 1];
  return months[0] || ADVENT_MONTHS[0];
}

export function getAdventMonthById(id) {
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(id || '') && id >= FIRST_RECURRING_MONTH) {
    // A profile can contain many years of claims. Looking up each one must
    // not rebuild and sort every earlier month during recovery (quadratic).
    for (let i = ADVENT_MONTHS_EXTRA.length - 1; i >= 0; i--) {
      const m = ADVENT_MONTHS_EXTRA[i];
      if (m.id !== id) continue;
      if (Array.isArray(m.rewards) && m.rewards.length === ADVENT_TOTAL_DAYS) return m;
      break; // An empty manifest placeholder cannot hide the bundled cycle.
    }
    return recurringAdventMonth(id);
  }
  return getAdventMonths(id).find(m => m.id === id) || null;
}

// The month the UI works with. Selection order: an explicit id, then the window
// that contains today, then the newest month that already started.
let ADVENT_ACTIVE_MONTH_ID = '';
export function setAdventActiveMonth(id) {
  ADVENT_ACTIVE_MONTH_ID = typeof id === 'string' && /^\d{4}-\d{2}$/.test(id) ? id : '';
  ADVENT_SELECTED_DAY = 0;
  return getAdventMonth();
}
export function getAdventMonth() {
  return (ADVENT_ACTIVE_MONTH_ID && getAdventMonthById(ADVENT_ACTIVE_MONTH_ID)) || getAdventMonthFor();
}

// An unavailable pack is not December: showing or granting fallback rewards
// under another month's dates would corrupt the player's progress.
export function getAdventDays(month = null) {
  const m = month || getAdventMonth();
  return isAdventMonthLoaded(m?.id, m) ? m.rewards : [];
}

// Pack rewards carry `kind` + `id`; the calendar and claim path expect
// `unlocks`. Use the same normalization for both claims and wardrobe hints.
function normalizeAdventDay(raw) {
  if (!raw) return null;
  if (Array.isArray(raw.unlocks)) return raw;
  const unlocks = raw.kind === 'trophy' || raw.kind === 'lore' ? [] : (raw.id ? [raw.id] : []);
  return { ...raw, unlocks };
}

export function getAdventDayConfig(dayNum, month = null) {
  const d = Math.trunc(Number(dayNum) || 0);
  const m = month || getAdventMonth();
  const raw = getAdventDays(m).find(item => item?.day === d) || null;
  const cfg = normalizeAdventDay(raw);
  if (!cfg) return null;
  // The annual badge is an extra award: it must not suppress a capsule when
  // the regular finale reward is already owned. It exists only in that year.
  if (d === 25 && /^\d{4}-12$/.test(m?.id || '') && m.id >= DECEMBER_MONTH_ID) {
    return { ...cfg, bonusUnlocks: [`badge_advent_${m.id.slice(0, 4)}`] };
  }
  return cfg;
}

function hasUnsupportedAdventReward(cfg) {
  return Boolean(cfg && [...cfg.unlocks, ...(cfg.bonusUnlocks || [])].some(id => !isValidCosmeticId(id)));
}

// Strings of a month: pack text (ru/en) with the built-in dictionary as a fallback.
export function getAdventMonthStrings(month = null, lang = null) {
  const m = month || getAdventMonth();
  const code = lang || (isEnglish() ? 'en' : 'ru');
  const packStrings = m?.strings?.[code];
  const base = adventDict();
  if (!packStrings && m?.pack && !isAdventMonthLoaded(m.id, m)) {
    const date = new Date(`${m.id}-01T00:00:00Z`);
    const monthLabel = Number.isFinite(date.getTime())
      ? new Intl.DateTimeFormat(code === 'en' ? 'en-US' : 'ru-RU', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(date)
      : m.id;
    return { ...base, modalTitle: fmt(base.adventPendingTitle, { month: monthLabel }),
      adventKicker: base.adventPendingKicker, __monthLabel: monthLabel };
  }
  const result = !packStrings ? { ...base, __monthLabel: m?.label || '' } : {
    ...base,
    modalTitle: packStrings.modalTitle || base.modalTitle,
    adventKicker: packStrings.kicker || base.adventKicker,
    // Monthly JSON stores the story as a string and the title by reward ID;
    // December stores {title, note}. Normalize both for the actual calendar.
    days: Object.fromEntries(Object.entries(packStrings.days || {}).map(([day, value]) => {
      if (typeof value !== 'string') return [day, value];
      const reward = getAdventDayConfig(Number(day), m);
      return [day, { title: packStrings.rewards?.[reward?.id] || base.adventCapsuleTitle, note: value }];
    })),
    rewards: { ...packStrings.rewards },
    __monthLabel: packStrings.label || m?.label || '',
  };
  if (m?.recurring) {
    result.days = { ...result.days };
    for (const reward of m.rewards) {
      if (reward.kind === 'rotation') result.days[reward.day] = { title: base.adventRotationTitle, note: base.adventRotationNote };
    }
  }
  return result;
}

function _monthFromDateStr(dateStr) {
  const m = /^(\d{4})-(\d{2})/.exec(String(dateStr || ''));
  return m ? `${m[1]}-${m[2]}` : '';
}

function _addDays(dateStr, days) {
  const [y, mo, d] = String(dateStr).split('-').map(Number);
  const t = Date.UTC(y, mo - 1, d) + days * 86_400_000;
  return getTodayUtcDateStr(new Date(t));
}

export function getAdventDayDateStr(dayNum, monthOrYear = null) {
  const d = Math.max(1, Math.min(ADVENT_TOTAL_DAYS, Math.trunc(Number(dayNum) || 1)));
  // Back-compat: a bare year used to mean "December of that year".
  if (typeof monthOrYear === 'number') return `${monthOrYear}-12-${String(d).padStart(2, '0')}`;
  const month = typeof monthOrYear === 'string' && /^\d{4}-\d{2}$/.test(monthOrYear)
    ? getAdventMonthById(monthOrYear)
    : (monthOrYear && monthOrYear.from ? monthOrYear : null);
  if (month) return _addDays(month.from, d - 1);
  return _addDays(getAdventMonthFor().from, d - 1);
}

// Only this month is playable, with one exception: the final month of the
// outgoing season remains open through the seven-day transition week.
export function getMaxUnlockableAdventDay(nowDate = raidNow(), month = null) {
  const today = getTodayUtcDateStr(nowDate);
  const m = month || getAdventMonthFor(today);
  if (!m || today < m.from) return 0;
  if (today > m.to) return getAdventTransition(nowDate)?.monthId === m.id ? ADVENT_TOTAL_DAYS : 0;
  const [y, mo, d] = m.from.split('-').map(Number);
  const [ty, tmo, td] = today.split('-').map(Number);
  const offset = Math.round((Date.UTC(ty, tmo - 1, td) - Date.UTC(y, mo - 1, d)) / 86_400_000);
  return Math.max(1, Math.min(ADVENT_TOTAL_DAYS, offset + 1));
}

export function getAdventDayAccess(dayNum, month, state = readAdventState(), now = raidNow()) {
  const d = Math.trunc(Number(dayNum) || 0);
  if (!month || d < 1 || d > ADVENT_TOTAL_DAYS || !isAdventMonthLoaded(month.id, month)) {
    return { allowed: false, reason: 'unavailable', catchup: false };
  }
  const today = getTodayUtcDateStr(now);
  const transition = getAdventTransition(now);
  const catchup = transition?.monthId === month.id;
  if (today < month.from) return { allowed: false, reason: 'future', catchup: false };
  if (today > month.to && !catchup) return { allowed: false, reason: 'closed', catchup: false };
  if (d > getMaxUnlockableAdventDay(now, month)) return { allowed: false, reason: 'future', catchup: false };
  const days = getAdventMonthState(month.id, state).days;
  if (catchup && !days[String(d)]?.claimed) {
    const next = Array.from({ length: ADVENT_TOTAL_DAYS }, (_, i) => i + 1)
      .find(n => !days[String(n)]?.claimed);
    if (d !== next) return { allowed: false, reason: 'sequence', catchup: true, next };
  }
  return { allowed: true, reason: '', catchup: Boolean(catchup) };
}

// Day number of today's contract, or null when today is outside the window
// (a catch-up day after the month, or before it starts).
export function getTodayAdventDayNum(nowDate = raidNow()) {
  // Only the first 25 days have a numbered Advent window. The daily contract
  // continues after that, even outside a season's transition week.
  return dayNumForDate(getTodayUtcDateStr(nowDate));
}

export function hashDateSeed(dateStr) {
  let h = 2166136261 >>> 0;
  const str = `RAID-DAILY-${dateStr}`;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return (h === 0 ? 133791 : h) >>> 0;
}

// Day number of a calendar date inside its month window, or null if the date
// falls outside any calendar month.
function dayNumForDate(dateStr) {
  const month = getAdventMonthFor(dateStr);
  if (!month) return null;
  if (dateStr < month.from || dateStr > month.to) return null;
  const [y, mo, d] = month.from.split('-').map(Number);
  const [ty, tmo, td] = dateStr.split('-').map(Number);
  const offset = Math.round((Date.UTC(ty, tmo - 1, td) - Date.UTC(y, mo - 1, d)) / 86_400_000);
  return offset >= 0 && offset < ADVENT_TOTAL_DAYS ? offset + 1 : null;
}

// Star days belong to their own month. December ships in the build; a missing
// or empty later pack must never inherit December's challenge rules.
export function getAdventStarInfo(dayNum, month = null) {
  const m = month || getAdventMonth();
  const raw = Array.isArray(m?.starDays) ? m.starDays
    : m?.id === DECEMBER_MONTH_ID ? STAR_SCHEDULE_FIXES[DECEMBER_MONTH_ID] : [];
  // Packs carry [{ day, challenge, stars }]; plain day numbers also work.
  const hit = raw.find(item => (typeof item === 'number' ? item : item?.day) === Math.trunc(Number(dayNum) || 0));
  if (!hit) return null;
  if (typeof hit === 'number') return { stars: 1, challenge: 'fast_boss' };
  return { stars: Math.max(1, Math.min(3, Math.trunc(Number(hit.stars) || 1))), challenge: String(hit.challenge || 'fast_boss') };
}

export function isAdventStarDay(dayNum, month = null) {
  return Boolean(getAdventStarInfo(dayNum, month));
}

export function getDailyContract(dateStr = getTodayUtcDateStr(), dayNumOverride = null) {
  const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test(String(dateStr || '')) ? String(dateStr) : getTodayUtcDateStr();
  const seed = hashDateSeed(cleanDate);
  // Deterministic non-repeating class index per day of year
  const [yr, mo, da] = cleanDate.split('-').map(Number);
  const dayOrdinal = Math.floor(Date.UTC(yr, mo - 1, da) / 86_400_000);
  const classIndex = ((dayOrdinal % CLASSES.length) + CLASSES.length) % CLASSES.length;
  const regionIndex = (((dayOrdinal * 3 + (seed & 3)) % REGION_ROTATION.length) + REGION_ROTATION.length) % REGION_ROTATION.length;
  const cls = CLASSES[classIndex] || CLASSES[0];
  const region = REGION_ROTATION[regionIndex] || 'earth';
  const todayStr = getTodayUtcDateStr();
  const derivedDay = dayNumOverride != null
    ? Math.max(1, Math.min(ADVENT_TOTAL_DAYS, Number(dayNumOverride)))
    : dayNumForDate(cleanDate);
  // ★ days are the fast ones: a shorter sprint with twice the bosses. The pack
  // of the month decides which calendar days are starred.
  const starInfo = derivedDay ? getAdventStarInfo(derivedDay, getAdventMonthFor(cleanDate)) : null;
  const star = Boolean(starInfo);
  return {
    date: cleanDate,
    dayNum: derivedDay,
    seed,
    classId: cls.id,
    region,
    mode: 'sprint',
    difficulty: 1,
    targetTurn: star ? STAR_DAY_TARGET_TURN : DAILY_SPRINT_TARGET_TURN,
    goldTurn: star ? STAR_DAY_GOLD_TURN : DAILY_SPRINT_GOLD_TURN,
    star,
    starChallenge: star ? starInfo.challenge : '',
    isToday: cleanDate === todayStr,
  };
}

// --- Persistent State: Cosmetics & Advent -----------------------------------
function defaultCosmeticsState() {
  return {
    unlocked: [],
    souvenirs: {},
    stamps: {},
    equipped: {
      ribbon: '',
      frame: '',
      // Per-surface frames: { arena: {id, on}, hud: {id, on} }
      frames: {
        arena: { id: '', on: true },
        hud: { id: '', on: true },
      },
      badge: '',
      title: '',
      trail: '',
      snow: false,
    },
  };
}

function defaultAdventState() {
  return {
    events: {},
    dailyBest: {},
  };
}

export function sanitizeCosmeticsState(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const unlocked = [];
  const seen = new Set();
  if (Array.isArray(src.unlocked)) {
    for (const id of src.unlocked) {
      if (typeof id === 'string' && isValidCosmeticId(id) && !seen.has(id)) {
        seen.add(id);
        unlocked.push(id);
      }
    }
  }
  const eq = src.equipped && typeof src.equipped === 'object' ? src.equipped : {};
  const legacyFrame = typeof eq.frame === 'string' && seen.has(eq.frame) && COSMETIC_FRAMES[eq.frame] ? eq.frame : '';
  const rawFrames = eq.frames && typeof eq.frames === 'object' ? eq.frames : {};
  const frames = {};
  for (const surface of FRAME_SURFACES) {
    const rec = rawFrames[surface.id] && typeof rawFrames[surface.id] === 'object' ? rawFrames[surface.id] : null;
    // `rec.id` may be a real id, an empty string, or null (a JSON null reaches
    // jsdom as null), so only a non-empty string counts as a pick.
    const id = rec && typeof rec.id === 'string' && seen.has(rec.id) && COSMETIC_FRAMES[rec.id] ? rec.id : '';
    // Surfaces are ON by default: an empty surface paints nothing, so a dark
    // switch would silently swallow the very first frame a pilot picks.
    // Only an explicit `on: false` turns a surface off.
    const on = rec ? rec.on !== false : true;
    frames[surface.id] = { id: id || (rec ? '' : legacyFrame), on };
  }
  const anyFrame = FRAME_SURFACES.map(f => frames[f.id].id).find(Boolean) || '';
  const equipped = {
    ribbon: typeof eq.ribbon === 'string' && seen.has(eq.ribbon) && COSMETIC_RIBBONS[eq.ribbon] ? eq.ribbon : '',
    frame: anyFrame,
    frames,
    badge: typeof eq.badge === 'string' && seen.has(eq.badge) && isCosmeticBadge(eq.badge) ? eq.badge : '',
    title: typeof eq.title === 'string' && seen.has(eq.title) && COSMETIC_TITLES.includes(eq.title) ? eq.title : '',
    trail: typeof eq.trail === 'string' && seen.has(eq.trail) && COSMETIC_TRAILS[eq.trail] ? eq.trail : '',
    // Снег зимой открыт всем, поэтому храним сам выбор: показывать его или
    // нет, решает getActiveCosmeticsState по сезону и владению.
    snow: Boolean(eq.snow),
  };
  const souvenirs = sanitizeAdventSouvenirs(src.souvenirs, unlocked);
  const stamps = sanitizeAdventStamps(src.stamps, unlocked);
  return { unlocked, equipped, souvenirs, stamps };
}

// One month bucket: the 25 day records of a single calendar month.
function sanitizeMonthDays(rawDays, month) {
  const days = {};
  const src = rawDays && typeof rawDays === 'object' ? rawDays : {};
  for (let d = 1; d <= ADVENT_TOTAL_DAYS; d++) {
    const k = String(d);
    const e = src[k];
    if (!e || typeof e !== 'object') continue;
    const bestScore = Math.max(0, Math.min(250_000, Math.trunc(Number(e.bestScore) || 0)));
    const bestTurn = Math.max(0, Math.min(500, Math.trunc(Number(e.bestTurn) || 0)));
    const won = Boolean(e.won);
    const completed = Boolean(e.completed || won || bestTurn >= DAILY_SPRINT_TARGET_TURN);
    const claimed = Boolean(e.claimed);
    const claimedAt = claimed ? Math.max(0, Math.trunc(Number(e.claimedAt) || 0)) : 0;
    const trophyClaimed = Boolean(e.trophyClaimed);
    const rewardIds = claimed && Array.isArray(e.rewardIds)
      ? [...new Set(e.rewardIds.filter(id => typeof id === 'string' && isValidCosmeticId(id)
          && adventCosmeticFirstMonth(id)))].slice(0, 16) : [];
    const rewardClaimedAt = sanitizeAdventRewardClaims(e.rewardClaimedAt, rewardIds, month, d);
    if (bestScore || bestTurn || won || completed || claimed || trophyClaimed) {
      days[k] = { bestScore, bestTurn, won, completed, claimed, claimedAt, trophyClaimed,
        ...(rewardIds.length ? { rewardIds } : {}),
        ...(Object.keys(rewardClaimedAt).length ? { rewardClaimedAt } : {}) };
    }
  }
  return days;
}

export function sanitizeAdventState(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const events = {};
  const rawEvents = src.events && typeof src.events === 'object' ? src.events : null;
  if (rawEvents) {
    for (const key of Object.keys(rawEvents).slice(0, MAX_ADVENT_EVENTS)) {
      if (!/^\d{4}-\d{2}$/.test(key)) continue;
      const bucket = rawEvents[key];
      if (!bucket || typeof bucket !== 'object') continue;
      events[key] = { days: sanitizeMonthDays(bucket.days, key) };
    }
  } else if (src.days && typeof src.days === 'object') {
    // Legacy flat state belonged to the month its seeds came from: December.
    const seedMonths = Object.keys(src.dailyBest && typeof src.dailyBest === 'object' ? src.dailyBest : {}).sort();
    const legacyId = _monthFromDateStr(seedMonths[seedMonths.length - 1]) || DECEMBER_MONTH_ID;
    const days = sanitizeMonthDays(src.days, legacyId);
    if (Object.keys(days).length) events[legacyId] = { days };
  }
  const dailyBest = {};
  const rawBest = src.dailyBest && typeof src.dailyBest === 'object' ? src.dailyBest : {};
  for (const [dateKey, val] of Object.entries(rawBest).slice(0, 45)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || !val || typeof val !== 'object') continue;
    dailyBest[dateKey] = {
      score: Math.max(0, Math.min(250_000, Math.trunc(Number(val.score) || 0))),
      turn: Math.max(0, Math.min(500, Math.trunc(Number(val.turn) || 0))),
      won: Boolean(val.won),
    };
  }
  return { events, dailyBest };
}

// ---- Per-month accessors -------------------------------------------------
export function getAdventMonthState(monthId, state = null) {
  const st = state || readAdventState();
  return { days: st.events?.[monthId]?.days || {} };
}

function ensureMonthBucket(st, monthId) {
  if (!st.events) st.events = {};
  if (!st.events[monthId]) st.events[monthId] = { days: {} };
  return st.events[monthId];
}

// Bound malformed saves without dropping any normal lifetime of monthly progress.
function pruneMonthBuckets(st) {
  const ids = Object.keys(st.events || {});
  if (ids.length <= MAX_ADVENT_EVENTS) return st;
  ids.sort();
  for (const id of ids.slice(0, ids.length - MAX_ADVENT_EVENTS)) delete st.events[id];
  return st;
}

const SNOW_FRAME_MS = 33;
const SNOW_ALPHA_BUCKETS = Object.freeze([
  'rgba(226,246,255,0.28)',
  'rgba(226,246,255,0.42)',
  'rgba(226,246,255,0.56)',
  'rgba(226,246,255,0.70)',
]);
const SNOW = {
  raf: 0,
  flakes: [],
  w: 0,
  h: 0,
  lastTs: 0,
  lastDrawTs: 0,
  running: false,
  enabled: false,
  needsResize: true,
  resizeBound: false,
};
let COSMETICS_CACHE = { raw: null, state: null };

function cloneCosmeticsState(src) {
  return {
    unlocked: src.unlocked.slice(),
    souvenirs: Object.fromEntries(Object.entries(src.souvenirs || {}).map(([k, rec]) => [k, { ...rec }])),
    stamps: { ...(src.stamps || {}) },
    equipped: {
      ...src.equipped,
      frames: Object.fromEntries(FRAME_SURFACES.map(s => [s.id, { ...src.equipped.frames[s.id] }])),
    },
  };
}

// Снегопад в Гараже: с 2026-12-11 владелец решил, что зимой он открыт всем,
// а не только тем, кто успел открыть первое окошко Адвента. Вне зимы работает
// прежнее правило — снег остаётся лишь сувениром сезона.
function isWinterMonth(now = raidNow()) {
  const month = now.getUTCMonth() + 1;
  return month === 12 || month === 1 || month === 2;
}

function snowAllowed(cos, now = raidNow()) {
  const at = now instanceof Date ? now : new Date(Number(now) || raidNowMs());
  if (!isAdventCosmeticAvailable('snow_garage', cos?.souvenirs || {}, at)) return false;
  return isWinterMonth(at) || Boolean((cos?.unlocked || []).includes('snow_garage'));
}

// Store the pilot's last picks unchanged. This view hides archived equipment
// from the game while letting it come back automatically in its own month.
export function getActiveCosmeticsState(state = readCosmeticsState(), now = raidNow()) {
  const active = cloneCosmeticsState(state);
  const retire = treeRetireRecord();
  const nowMs = now instanceof Date ? now.getTime() : Number(now) || raidNowMs();
  const available = id => !id
    || (isAdventCosmeticAvailable(id, active.souvenirs, now) && !isTreeTrailArchived(id, retire, nowMs));
  for (const slot of ['ribbon', 'badge', 'title', 'trail']) {
    if (!available(active.equipped[slot])) active.equipped[slot] = '';
  }
  for (const surface of FRAME_SURFACES) {
    const rec = active.equipped.frames[surface.id];
    if (!available(rec.id)) rec.id = '';
  }
  active.equipped.frame = FRAME_SURFACES.map(s => active.equipped.frames[s.id].id).find(Boolean) || '';
  if (!snowAllowed(active, now)) active.equipped.snow = false;
  return active;
}

// Internal read-only snapshot. Always consult profileStorage, including its
// account check, so profile switches and another tab's changes take effect on
// the next read. Public callers still receive a clone they may safely edit.
function readCachedCosmeticsState() {
  try {
    const raw = profileStorage.getItem(COSMETICS_STORAGE_KEY);
    if (!raw) {
      COSMETICS_CACHE = { raw: null, state: null };
      SNOW.enabled = false;
      return null;
    }
    if (raw !== COSMETICS_CACHE.raw || !COSMETICS_CACHE.state) {
      COSMETICS_CACHE = { raw, state: sanitizeCosmeticsState(JSON.parse(raw)) };
    }
    const state = COSMETICS_CACHE.state;
    // Reading one equipped slot must not season-check and clone every other
    // slot twice on every tile of a long battle chain.
    SNOW.enabled = Boolean(state.equipped.snow && snowAllowed(state));
    return state;
  } catch (e) {
    COSMETICS_CACHE = { raw: null, state: null };
    SNOW.enabled = false;
    return null;
  }
}
export function readCosmeticsState() {
  const state = readCachedCosmeticsState();
  return state ? cloneCosmeticsState(state) : defaultCosmeticsState();
}

function readSouvenirBackup(unlocked = []) {
  const read = key => {
    try { return JSON.parse(profileStorage.getItem(key) || '{}'); }
    catch (e) { return {}; }
  };
  // Read every generation even after migration: a player can make another
  // choice while downgraded. Never let an unowned entry displace an owned one.
  let merged = {};
  for (const key of [SOUVENIR_BACKUP_STORAGE_KEY, PREVIOUS_ADVENT_SOUVENIR_BACKUP_KEY, LEGACY_ADVENT_SOUVENIR_BACKUP_KEY]) {
    merged = mergeAdventSouvenirBackups(merged, read(key), unlocked);
  }
  return merged;
}

function saveSouvenirBackup(choices, unlocked, previous = readSouvenirBackup(unlocked)) {
  const merged = mergeAdventSouvenirBackups(previous, choices, unlocked);
  if (!Object.keys(merged).length) return;
  try {
    const raw = JSON.stringify(merged);
    if (profileStorage.getItem(SOUVENIR_BACKUP_STORAGE_KEY) !== raw) profileStorage.setItem(SOUVENIR_BACKUP_STORAGE_KEY, raw);
  } catch (e) { /* the normal profile still works if storage is unavailable */ }
}

function readStampBackup() {
  try { return sanitizeAdventStamps(JSON.parse(profileStorage.getItem(ADVENT_STAMP_BACKUP_KEY) || '{}')); }
  catch (e) { return {}; }
}

function saveStampBackup(stamps) {
  const merged = mergeAdventStamps(readStampBackup(), sanitizeAdventStamps(stamps));
  if (!Object.keys(merged).length) return;
  try {
    const raw = JSON.stringify(merged);
    if (profileStorage.getItem(ADVENT_STAMP_BACKUP_KEY) !== raw) profileStorage.setItem(ADVENT_STAMP_BACKUP_KEY, raw);
  } catch (e) { /* cloud and the ordinary profile remain usable */ }
}

export function writeCosmeticsState(state, { sync = true } = {}) {
  const clean = sanitizeCosmeticsState(state);
  const stamps = readStampBackup();
  // A stamp is written only for an earned Advent item; it also restores an
  // annual badge that an older offline build did not recognise and discarded.
  for (const id of Object.keys(stamps)) {
    if (isValidCosmeticId(id) && !clean.unlocked.includes(id)) clean.unlocked.push(id);
  }
  clean.stamps = mergeAdventStamps(clean.stamps, sanitizeAdventStamps(stamps, clean.unlocked));
  const backup = readSouvenirBackup(clean.unlocked);
  // Only an item actually owned in this profile can be restored as a choice.
  clean.souvenirs = mergeAdventSouvenirs(clean.souvenirs, sanitizeAdventSouvenirs(backup, clean.unlocked));
  const raw = JSON.stringify(clean);
  try { profileStorage.setItem(COSMETICS_STORAGE_KEY, raw); } catch (e) {}
  saveSouvenirBackup(clean.souvenirs, clean.unlocked, backup);
  saveStampBackup(clean.stamps);
  COSMETICS_CACHE = { raw, state: clean };
  const active = getActiveCosmeticsState(clean);
  SNOW.enabled = Boolean(active.equipped.snow && snowAllowed(active));
  applyCosmeticsToDom(clean);
  if (sync) HOOKS.syncCloud?.();
  return clean;
}

export function readAdventState() {
  try {
    const raw = profileStorage.getItem(ADVENT_STORAGE_KEY);
    if (raw) return sanitizeAdventState(JSON.parse(raw));
    // First run on v2: fold the December v1 progress into its month bucket.
    const legacy = profileStorage.getItem(ADVENT_LEGACY_STORAGE_KEY);
    if (legacy) {
      const migrated = sanitizeAdventState(JSON.parse(legacy));
      try { profileStorage.setItem(ADVENT_STORAGE_KEY, JSON.stringify(migrated)); } catch (e) {}
      return migrated;
    }
    return defaultAdventState();
  } catch (e) {
    return defaultAdventState();
  }
}

export function writeAdventState(state, { sync = true } = {}) {
  const clean = pruneMonthBuckets(sanitizeAdventState(state));
  try { profileStorage.setItem(ADVENT_STORAGE_KEY, JSON.stringify(clean)); } catch (e) {}
  try { profileStorage.removeItem(ADVENT_LEGACY_STORAGE_KEY); } catch (e) {}
  updateAdventGarageBadge();
  if (sync) HOOKS.syncCloud?.();
  return clean;
}

export function mergeCloudCosmeticsAndAdvent(remoteCosmetics, remoteAdvent) {
  let changed = false;
  if (remoteCosmetics && typeof remoteCosmetics === 'object') {
    const local = readCosmeticsState();
    const remote = sanitizeCosmeticsState(remoteCosmetics);
    const mergedUnlocked = Array.from(new Set([...local.unlocked, ...remote.unlocked]));
    if (mergedUnlocked.length > local.unlocked.length) changed = true;
    // A partial cloud update may refer to an item already owned locally, so
    // validate the raw choices against the union rather than the remote subset.
    const remoteSouvenirs = sanitizeAdventSouvenirs(remoteCosmetics.souvenirs, mergedUnlocked);
    const souvenirs = mergeAdventSouvenirs(local.souvenirs, remoteSouvenirs);
    if (JSON.stringify(souvenirs) !== JSON.stringify(local.souvenirs)) changed = true;
    const stamps = mergeAdventStamps(local.stamps, sanitizeAdventStamps(remoteCosmetics.stamps, mergedUnlocked));
    if (JSON.stringify(stamps) !== JSON.stringify(local.stamps)) changed = true;
    const mergedEq = { ...local.equipped };
    for (const slot of ['ribbon', 'frame', 'badge', 'title', 'trail']) {
      if (!mergedEq[slot] && remote.equipped[slot]) {
        mergedEq[slot] = remote.equipped[slot];
        changed = true;
      }
    }
    // Per-surface frames travel in their own slot: the loop above only fills an
    // empty slot and would otherwise leave a second device's per-surface pick
    // on the server unused. A surface the pilot never chose is still adopted,
    // the same way the single legacy slot is; an explicit local choice wins.
    mergedEq.frames = mergedEq.frames || defaultCosmeticsState().equipped.frames;
    for (const surface of FRAME_SURFACES) {
      const localRec = mergedEq.frames[surface.id] || { id: '', on: true };
      const remoteRec = remote.equipped.frames?.[surface.id];
      if (localRec.id || !remoteRec || !remoteRec.id) continue;
      mergedEq.frames[surface.id] = { id: remoteRec.id, on: remoteRec.on !== false };
      changed = true;
    }
    if (!mergedEq.snow && remote.equipped.snow && mergedUnlocked.includes('snow_garage')) {
      mergedEq.snow = true;
      changed = true;
    }
    if (changed) writeCosmeticsState({ unlocked: mergedUnlocked, equipped: mergedEq, souvenirs, stamps }, { sync: false });
  }
  if (remoteAdvent && typeof remoteAdvent === 'object') {
    const local = readAdventState();
    const remote = sanitizeAdventState(remoteAdvent);
    let advChanged = false;
    // Merge bucket by bucket: a month present on one device must not be lost.
    const events = JSON.parse(JSON.stringify(local.events || {}));
    for (const [monthId, remoteBucket] of Object.entries(remote.events || {})) {
      if (!/^\d{4}-\d{2}$/.test(monthId)) continue;
      if (!events[monthId]) events[monthId] = { days: {} };
      const days = events[monthId].days || (events[monthId].days = {});
      for (let d = 1; d <= ADVENT_TOTAL_DAYS; d++) {
        const k = String(d);
        const r = remoteBucket.days?.[k];
        if (!r) continue;
        const l = days[k] || { bestScore: 0, bestTurn: 0, won: false, completed: false, claimed: false, claimedAt: 0, trophyClaimed: false };
        const next = {
          bestScore: Math.max(l.bestScore, r.bestScore),
          bestTurn: Math.max(l.bestTurn, r.bestTurn),
          won: Boolean(l.won || r.won),
          completed: Boolean(l.completed || r.completed || l.won || r.won),
          claimed: Boolean(l.claimed || r.claimed),
          claimedAt: mergeAdventClaimTimes(l.claimedAt, r.claimedAt, monthId, d),
          trophyClaimed: Boolean(l.trophyClaimed || r.trophyClaimed),
        };
        const rewardIds = [...new Set([...(l.rewardIds || []), ...(r.rewardIds || [])])].slice(0, 16);
        if (next.claimed && rewardIds.length) next.rewardIds = rewardIds;
        const rewardClaimedAt = sanitizeAdventRewardClaims(
          mergeAdventRewardClaims(l.rewardClaimedAt, r.rewardClaimedAt), rewardIds, monthId, d,
        );
        if (Object.keys(rewardClaimedAt).length) next.rewardClaimedAt = rewardClaimedAt;
        if (JSON.stringify(next) !== JSON.stringify(l)) {
          days[k] = next;
          advChanged = true;
        }
      }
    }
    const dailyBest = { ...local.dailyBest };
    for (const [dk, rv] of Object.entries(remote.dailyBest)) {
      const lv = dailyBest[dk];
      if (!lv || rv.score > lv.score || (rv.score === lv.score && rv.turn > lv.turn) || (rv.won && !lv.won)) {
        dailyBest[dk] = {
          score: Math.max(rv.score, lv ? lv.score : 0),
          turn: Math.max(rv.turn, lv ? lv.turn : 0),
          won: Boolean(rv.won || (lv ? lv.won : false)),
        };
        advChanged = true;
      }
    }
    if (advChanged) {
      writeAdventState({ events, dailyBest }, { sync: false });
      changed = true;
    }
  }
  if (repairClaimedAdventRewards({ sync: true })) changed = true;
  return changed;
}

// Restore only cosmetics for already-claimed windows. Old builds could drop an
// unknown new ID while keeping the claim; the fixed release map makes those
// earned items recoverable even offline. Retired trails remain in the inventory
// alongside their corrected arcs. Restore only previously chosen souvenirs;
// never grant extra capsules or choose a souvenir on the player's behalf.
export function repairClaimedAdventRewards({ sync = true } = {}) {
  const adv = readAdventState();
  const cos = readCosmeticsState();
  let changed = false;
  for (const [month, fixes] of Object.entries(REWARD_FIXES)) {
    for (const [day, fix] of Object.entries(fixes)) {
      if (adv.events?.[month]?.days?.[day]?.claimed && !cos.unlocked.includes(fix.id)) {
        cos.unlocked.push(fix.id);
        changed = true;
      }
    }
  }
  for (const [month, days] of Object.entries(CLAIMED_REWARD_RECOVERY)) {
    for (const [day, ids] of Object.entries(days)) {
      if (!adv.events?.[month]?.days?.[day]?.claimed) continue;
      for (const id of ids) {
        if (isValidCosmeticId(id) && !cos.unlocked.includes(id)) {
          cos.unlocked.push(id);
          changed = true;
        }
      }
    }
  }
  // Backups survive a downgrade that discarded an unfamiliar badge or field.
  // A stamp is evidence of a prior grant, not a new random/capsule payout.
  const savedStamps = readStampBackup();
  for (const id of Object.keys(savedStamps)) {
    if (isValidCosmeticId(id) && !cos.unlocked.includes(id)) { cos.unlocked.push(id); changed = true; }
  }
  const backedStamps = mergeAdventStamps(cos.stamps, sanitizeAdventStamps(savedStamps, cos.unlocked));
  if (JSON.stringify(backedStamps) !== JSON.stringify(cos.stamps)) { cos.stamps = backedStamps; changed = true; }
  for (const [month, bucket] of Object.entries(adv.events || {})) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) continue;
    const year = Number(month.slice(0, 4));
    const originals = originalAdventRewards(month, ADVENT_DAYS_CONFIG);
    const recurring = month >= FIRST_RECURRING_MONTH ? getAdventMonthById(month) : null;
    for (const [day, rec] of Object.entries(bucket.days || {})) {
      if (!rec.claimed) continue;
      const original = normalizeAdventDay(originals[Number(day) - 1]);
      const config = recurring ? getAdventDayConfig(Number(day), recurring) : original;
      const annualId = day === '25' && month.endsWith('-12') && month >= DECEMBER_MONTH_ID
        ? `badge_advent_${year}` : '';
      // Receipts record actual grants, not every reward displayed on the day.
      // Validate them against that window so malformed saves cannot turn a
      // rotation into a later-season item or another year's exclusive badge.
      const receipt = (rec.rewardIds || []).filter(id => id === annualId
        || config?.unlocks?.includes(id)
        || (config?.kind === 'rotation' && adventRotationEligible(id, month)));
      const ids = [...receipt, ...(original?.unlocks || []), ...(annualId ? [annualId] : [])];
      const claimYear = adventClaimYear(rec.claimedAt, month, day);
      for (const id of new Set(ids)) {
        const first = adventCosmeticFirstMonth(id), annual = annualAdventBadgeYear(id);
        if (!isValidCosmeticId(id) || !first || first > month
            || (annual && (day !== '25' || month !== `${annual}-12`))) continue;
        if (!cos.unlocked.includes(id)) { cos.unlocked.push(id); changed = true; }
        // The per-item timestamp is paired with the actual grant. A day-level
        // timestamp alone is safe only for the exclusive finale or an original
        // fixed item in its release year; never date a merged rotation receipt
        // using a different device's claim.
        const receiptYear = receipt.includes(id) ? adventClaimYear(rec.rewardClaimedAt?.[id], month, day) : 0;
        const earnedYear = receiptYear || ((id === annualId || (first === month && claimYear === year)) ? claimYear : 0);
        if (!earnedYear) continue;
        const stamp = sanitizeAdventStamps({ [id]: earnedYear }, cos.unlocked);
        const merged = mergeAdventStamps(cos.stamps, stamp);
        if (JSON.stringify(merged) !== JSON.stringify(cos.stamps)) { cos.stamps = merged; changed = true; }
      }
    }
  }
  const backup = readSouvenirBackup(cos.unlocked);
  const restored = mergeAdventSouvenirs(cos.souvenirs, sanitizeAdventSouvenirs(backup, cos.unlocked));
  if (JSON.stringify(restored) !== JSON.stringify(cos.souvenirs)) {
    cos.souvenirs = restored;
    changed = true;
  }
  if (changed) writeCosmeticsState(cos, { sync });
  else {
    saveSouvenirBackup(cos.souvenirs, cos.unlocked, backup);
    saveStampBackup(cos.stamps);
  }
  return changed;
}

export function chooseAdventSouvenir(id, now = raidNow()) {
  const transition = getAdventTransition(now);
  if (!transition) return { ok: false, reason: 'outside_transition' };
  const cos = readCosmeticsState();
  if (cos.souvenirs[transition.cycle]) return { ok: false, reason: 'already_chosen' };
  if (!cos.unlocked.includes(id) || adventCosmeticSeason(id) !== transition.season
      || !adventCosmeticHasArrived(id, now)) return { ok: false, reason: 'not_eligible' };
  cos.souvenirs[transition.cycle] = { id, chosenAt: now.getTime() };
  writeCosmeticsState(cos);
  return { ok: true, cycle: transition.cycle, id };
}

// --- Cosmetic Accessors for Combat Canvas, CSS, Leaderboards & Radio --------
function activeCombatCosmetic(state, slot, catalog) {
  const id = state?.equipped[slot];
  return id && isAdventCosmeticAvailable(id, state.souvenirs) && !isTreeTrailArchived(id, treeRetireRecord())
    ? catalog[id] || null : null;
}
export function getEquippedRibbonPalette() {
  const ribbon = activeCombatCosmetic(readCachedCosmeticsState(), 'ribbon', COSMETIC_RIBBONS);
  return ribbon?.colors || null;
}

export function getEquippedTrailConfig() {
  return activeCombatCosmetic(readCachedCosmeticsState(), 'trail', COSMETIC_TRAILS);
}

// A trail uses either its own palette or the ribbon's. Resolve both from one
// profile read, while checking the current UTC season for each equipped item.
export function getCombatTrailCosmetics() {
  const state = readCachedCosmeticsState();
  const trail = activeCombatCosmetic(state, 'trail', COSMETIC_TRAILS);
  const ribbon = trail?.colors?.length ? null : activeCombatCosmetic(state, 'ribbon', COSMETIC_RIBBONS);
  return { trail, ribbon: ribbon?.colors || null };
}

export function unlockCosmeticId(id, { equip = false, sync = true } = {}) {
  if (typeof id !== 'string' || !isValidCosmeticId(id)) return false;
  const cos = readCosmeticsState();
  let changed = false;
  if (!cos.unlocked.includes(id)) {
    cos.unlocked.push(id);
    changed = true;
  }
  if (equip && isAdventCosmeticAvailable(id, cos.souvenirs)) {
    if (id === 'snow_garage') { cos.equipped.snow = true; changed = true; }
    else if (COSMETIC_RIBBONS[id]) { cos.equipped.ribbon = id; changed = true; }
    else if (COSMETIC_FRAMES[id]) { cos.equipped.frame = id; changed = true; }
    else if (isCosmeticBadge(id)) { cos.equipped.badge = id; changed = true; }
    else if (COSMETIC_TRAILS[id]) { cos.equipped.trail = id; changed = true; }
    else if (COSMETIC_TITLES.includes(id)) { cos.equipped.title = id; changed = true; }
  }
  if (changed) writeCosmeticsState(cos, { sync });
  return changed;
}

export function getCosmeticBadgeGlyph(badgeId) {
  const year = annualAdventBadgeYear(badgeId);
  return year ? `✦ ${year}` : (typeof badgeId === 'string' && Object.hasOwn(COSMETIC_BADGES, badgeId) ? COSMETIC_BADGES[badgeId].glyph : '');
}

export function getCosmeticBadgeLabel(id) {
  const year = annualAdventBadgeYear(id), dict = adventDict();
  if (year) return fmt(dict.adventAnnualName, { year });
  return typeof id === 'string' && Object.hasOwn(COSMETIC_BADGES, id) ? (dict.badges?.[id] || id) : '';
}

export function getCosmeticFrameLabel(id) {
  return typeof id === 'string' && Object.hasOwn(COSMETIC_FRAMES, id) ? (adventDict().frames?.[id] || id) : '';
}

// A year is only worth printing when it is NOT the year the souvenir was first
// introduced: "с 2026" on a 2026 souvenir is noise in every list and profile.
// It appears when the player picked the same souvenir again in a later year, so
// it means something (a repeat), not "this is old".
export function getAdventStampLabel(year, originYear = 0) {
  const first = Number(originYear) >= 2026 && Number(originYear) <= 9999
    ? Number(originYear) : FIRST_ADVENT_ORIGIN_YEAR;
  return Number.isInteger(year) && year > first && year <= 9999
    ? fmt(adventDict().cosmeticSince, { year }) : '';
}

// The year an Advent souvenir first existed. Everything from that season is
// assumed: a player who re-picks it in a later year gets the stamp, exactly the
// case the label was meant for.
export const FIRST_ADVENT_ORIGIN_YEAR = 2026;

export function getCosmeticTitleLabel(titleId) {
  if (!titleId || !COSMETIC_TITLES.includes(titleId)) return '';
  const dict = getAdventMonthStrings();
  return dict?.titles?.[titleId] || ADVENT_RU.titles[titleId] || '';
}

// Public rows already carry an equipped appearance; the compact, expandable
// profile exposes its individual stamps without requesting private inventory.
export function getLeaderboardFrameHtml(entry) {
  const frame = typeof entry?.frame === 'string' && Object.hasOwn(COSMETIC_FRAMES, entry.frame)
    ? COSMETIC_FRAMES[entry.frame] : null;
  const name = frame && getCosmeticFrameLabel(frame.id);
  if (!frame || !name) return '';
  const stamp = getAdventStampLabel(entry.frame_year);
  return `<div class="lb-cos-frame"><span class="lb-cos-frame-art" aria-hidden="true" style="background-image:var(${frame.artVar})"></span>`
    + `<span>${escapeHtml(name)}${stamp ? ` · ${escapeHtml(stamp)}` : ''}</span></div>`;
}

export function getLeaderboardProfileHtml(entry) {
  const dict = adventDict();
  const badge = getCosmeticBadgeLabel(entry?.badge), title = getCosmeticTitleLabel(entry?.title);
  const frame = getCosmeticFrameLabel(entry?.frame);
  const item = (label, name, year) => {
    if (!name) return '';
    const stamp = getAdventStampLabel(year);
    return `<li>${escapeHtml(label)}: ${escapeHtml(name)}${stamp ? ` · ${escapeHtml(stamp)}` : ''}</li>`;
  };
  const items = item(dict.wardrobeItemBadge, badge, entry?.badge_year)
    + item(dict.wardrobeItemTitle, title, entry?.title_year)
    + item(dict.wardrobeItemFrame, frame, entry?.frame_year);
  if (!items) return '';
  return `<details class="lb-pilot-profile"><summary>${escapeHtml(dict.pilotProfileSummary)}</summary><ul>${items}</ul></details>`;
}

export function getEquippedTitleLabel() {
  return getCosmeticTitleLabel(getActiveCosmeticsState().equipped.title);
}

export function isGarageSnowEnabled() {
  const cos = getActiveCosmeticsState();
  return Boolean(cos.equipped.snow && snowAllowed(cos));
}

export function applyCosmeticsToDom(state = readCosmeticsState()) {
  state = getActiveCosmeticsState(state);
  const root = document.documentElement;
  if (!root) return;
  SNOW.enabled = Boolean(state.equipped?.snow && snowAllowed(state));
  // One data attribute per surface, so the arena, the Garage roster and the
  // battle HUD can each wear a different frame — or none at all.
  for (const surface of FRAME_SURFACES) {
    const key = `cosmeticFrame${surface.id[0].toUpperCase()}${surface.id.slice(1)}`;
    const rec = state.equipped?.frames?.[surface.id];
    if (rec && rec.on !== false && rec.id && COSMETIC_FRAMES[rec.id]) root.dataset[key] = rec.id;
    else delete root.dataset[key];
  }
  // Legacy hook: the first enabled surface, kept for any CSS/JS that still asks.
  const legacy = FRAME_SURFACES
    .map(f => root.dataset[`cosmeticFrame${f.id[0].toUpperCase()}${f.id.slice(1)}`])
    .find(Boolean);
  if (legacy) root.dataset.cosmeticFrame = legacy;
  else delete root.dataset.cosmeticFrame;
  syncGarageSnow();
}

// Per-surface frame control used by the Wardrobe. `on` toggles a surface
// without forgetting which frame was picked for it.
export function setSurfaceFrame(surface, { id, on } = {}) {
  if (!FRAME_SURFACES.some(s => s.id === surface)) return false;
  const cos = readCosmeticsState();
  cos.equipped.frames = cos.equipped.frames || defaultCosmeticsState().equipped.frames;
  const rec = cos.equipped.frames[surface] || { id: '', on: true };
  if (id !== undefined) {
    if (id && (!cos.unlocked.includes(id) || !isAdventCosmeticAvailable(id, cos.souvenirs))) return false;
    rec.id = id || '';
    // Picking artwork means "wear it here": switch the surface back on.
    if (id) rec.on = true;
  }
  if (on !== undefined) rec.on = Boolean(on);
  cos.equipped.frames[surface] = rec;
  cos.equipped.frame = FRAME_SURFACES.map(f => cos.equipped.frames[f.id]?.id).find(Boolean) || '';
  writeCosmeticsState(cos);
  return true;
}

export function readSurfaceFrames() {
  const cos = readCosmeticsState();
  const out = {};
  for (const surface of FRAME_SURFACES) {
    const rec = cos.equipped.frames?.[surface.id] || { id: '', on: true };
    out[surface.id] = { id: rec.id || '', on: rec.on !== false };
  }
  return out;
}

export function equipCosmetic(slot, id) {
  const cos = readCosmeticsState();
  if (slot === 'snow') {
    if (id && !snowAllowed(cos)) return false;
    cos.equipped.snow = Boolean(id);
    writeCosmeticsState(cos);
    return true;
  }
  if (!['ribbon', 'frame', 'badge', 'title', 'trail'].includes(slot)) return false;
  if (id && (!cos.unlocked.includes(id) || !isAdventCosmeticAvailable(id, cos.souvenirs)
      || (COSMETIC_TRAILS[id] && isTreeTrailArchived(id, treeRetireRecord())))) return false;
  cos.equipped[slot] = id || '';
  // Picking a frame in the generic slot applies it to every surface that has no
  // explicit choice yet, which keeps the old one-click behaviour for pilots who
  // never open the per-surface controls.
  if (slot === 'frame') {
    cos.equipped.frames = cos.equipped.frames || defaultCosmeticsState().equipped.frames;
    for (const surface of FRAME_SURFACES) {
      const rec = cos.equipped.frames[surface.id] || { id: '', on: true };
      cos.equipped.frames[surface.id] = { id: rec.id || id || '', on: rec.on !== false };
    }
  }
  writeCosmeticsState(cos);
  return true;
}

// --- Lightweight Garage Snowfall (only on Garage screen, auto-pauses in combat & modals) -
function onSnowViewportResize() {
  SNOW.needsResize = true;
}

function isGarageObscuredByModal() {
  return Boolean(ADVENT_OPEN || el('advent-modal')?.classList.contains('show'));
}

function isSnowReducedMotion() {
  try {
    return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
  } catch (e) {
    return false;
  }
}

export function stopGarageSnow() {
  const wasDrawn = SNOW.running || SNOW.w > 0;
  SNOW.running = false;
  if (SNOW.raf) {
    cancelAnimationFrame(SNOW.raf);
    SNOW.raf = 0;
  }
  if (SNOW.resizeBound) {
    SNOW.resizeBound = false;
    window.removeEventListener?.('resize', onSnowViewportResize);
    window.removeEventListener?.('orientationchange', onSnowViewportResize);
  }
  const canvas = el('garage-snow-canvas');
  if (canvas) {
    canvas.hidden = true;
    if (wasDrawn) {
      const ctx = canvas.getContext?.('2d');
      if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
  }
}

export function syncGarageSnow() {
  const picker = el('class-picker');
  const canvas = el('garage-snow-canvas');
  const active = Boolean(
    canvas && picker && picker.classList.contains('show')
    && !picker.classList.contains('region-mode-open')
    && !isGarageObscuredByModal()
    && !document.hidden
    && !isSnowReducedMotion()
    && isGarageSnowEnabled()
  );
  if (!active) {
    if (SNOW.running || SNOW.w > 0 || (canvas && !canvas.hidden)) stopGarageSnow();
    return;
  }
  canvas.hidden = false;
  SNOW.needsResize = true;
  if (SNOW.running) return;
  const ctx = canvas.getContext?.('2d');
  if (!ctx) return;
  SNOW.running = true;
  SNOW.lastTs = 0;
  SNOW.lastDrawTs = 0;
  if (!SNOW.resizeBound) {
    SNOW.resizeBound = true;
    window.addEventListener?.('resize', onSnowViewportResize, { passive: true });
    window.addEventListener?.('orientationchange', onSnowViewportResize, { passive: true });
  }

  // Size from viewport (canvas is position:fixed; inset:0) — zero forced layout reflow in rAF.
  const ensureSize = () => {
    if (!SNOW.needsResize && SNOW.w > 0 && SNOW.h > 0) return;
    SNOW.needsResize = false;
    const w = Math.max(1, Math.round(window.innerWidth || 360));
    const h = Math.max(1, Math.round(window.innerHeight || 640));
    if (SNOW.w !== w || SNOW.h !== h || !SNOW.flakes.length) {
      SNOW.w = w; SNOW.h = h;
      canvas.width = w;
      canvas.height = h;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      SNOW.flakes = Array.from({ length: 24 }, (_, i) => ({
        x: ((i * 73.1 + 19) % 100) * 0.01 * w,
        y: ((i * 41.7 + 7) % 100) * 0.01 * h,
        r: 1.1 + (i % 4) * 0.55,
        vy: 14 + (i % 5) * 6.5,
        vx: -6 + (i % 7) * 2.1,
        bucket: i % SNOW_ALPHA_BUCKETS.length,
        phase: i * 0.9,
      }));
    }
  };

  const step = now => {
    SNOW.raf = 0;
    if (
      !SNOW.running
      || !SNOW.enabled
      || ADVENT_OPEN
      || document.hidden
      || !picker.classList.contains('show')
      || picker.classList.contains('region-mode-open')
    ) {
      stopGarageSnow();
      return;
    }
    if (SNOW.lastDrawTs && (now - SNOW.lastDrawTs) < SNOW_FRAME_MS) {
      SNOW.raf = requestAnimationFrame(step);
      return;
    }
    ensureSize();
    const dt = SNOW.lastTs ? Math.min(0.08, Math.max(0.016, (now - SNOW.lastTs) / 1000)) : 0.033;
    SNOW.lastTs = now;
    SNOW.lastDrawTs = now;
    ctx.clearRect(0, 0, SNOW.w, SNOW.h);
    const hasMoveTo = typeof ctx.moveTo === 'function';
    for (let b = 0; b < SNOW_ALPHA_BUCKETS.length; b++) {
      ctx.fillStyle = SNOW_ALPHA_BUCKETS[b];
      ctx.beginPath();
      for (let i = b; i < SNOW.flakes.length; i += SNOW_ALPHA_BUCKETS.length) {
        const f = SNOW.flakes[i];
        f.y += f.vy * dt;
        f.x += (f.vx + Math.sin(now * 0.001 + f.phase) * 7) * dt;
        if (f.y > SNOW.h + 6) { f.y = -6; f.x = (f.x + SNOW.w * 0.37) % SNOW.w; }
        if (f.x < -8) f.x = SNOW.w + 6;
        if (f.x > SNOW.w + 8) f.x = -6;
        if (hasMoveTo) ctx.moveTo(f.x + f.r, f.y);
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      }
      ctx.fill();
    }
    SNOW.raf = requestAnimationFrame(step);
  };
  SNOW.raf = requestAnimationFrame(step);
}

// --- Reward Granting & Daily Run Completion ---------------------------------
function grantAdventTrophyReward() {
  const dict = adventDict();
  const locked = CLASSES.filter(c => c.id !== 'adventurer' && !isClassUnlocked(c.id));
  if (locked.length) {
    const pick = locked[Math.floor(Math.random() * locked.length)];
    unlockClass(pick.id);
    syncClassAchievements();
    queueCapsuleReveal(pick.id);
    HOOKS.refreshGarageCards?.();
    return fmt(dict.trophyUnlockMsg, { name: pick.name });
  }
  const upgradable = CLASSES.filter(c => classLevelOf(c.id) < 10);
  if (upgradable.length) {
    const pick = upgradable[Math.floor(Math.random() * upgradable.length)];
    levelUpClass(pick.id);
    syncClassAchievements();
    if (classLevelOf(pick.id) === 5) setStoryEvent('after_lv5');
    HOOKS.refreshGarageCards?.();
    return fmt(dict.trophyLevelMsg, { name: pick.name, lv: classLevelOf(pick.id) });
  }
  return dict.trophyMaxedMsg;
}

function pickAdventRotationReward(month, day, unlocked) {
  if (!month?.recurring) return '';
  const owned = new Set(unlocked || []);
  const fixed = new Set(month.rewards.filter(r => r.kind !== 'rotation')
    .flatMap(r => normalizeAdventDay(r)?.unlocks || []));
  const candidates = Object.keys(ADVENT_COSMETIC_MONTHS).filter(id => adventRotationEligible(id, month.id)).sort();
  if (!candidates.length) return '';
  const year = Number(month.id.slice(0, 4)), number = Number(month.id.slice(5, 7));
  const start = (year * 31 + number * 17 + day * 13) % candidates.length;
  const ordered = candidates.slice(start).concat(candidates.slice(0, start));
  // Prefer items not promised by a fixed window, but never hand out a capsule
  // while any eligible seasonal item is still missing.
  return ordered.find(id => !owned.has(id) && !fixed.has(id)) || ordered.find(id => !owned.has(id)) || '';
}

export function claimAdventDay(dayNum, monthId = null) {
  const d = Math.trunc(Number(dayNum) || 0);
  const month = monthId ? getAdventMonthById(monthId) : getAdventMonth();
  const cfg = month && getAdventDayConfig(d, month);
  if (!cfg || cfg.kind === 'trail' || cfg.unlocks.some(cid => typeof cid !== 'string' || cid.startsWith('trail_'))) {
    return { ok: false, reason: 'invalid_day' };
  }
  // A future pack may arrive before this client knows its cosmetic IDs. Do not
  // mark the gift claimed if sanitizeCosmeticsState would discard the item.
  if (hasUnsupportedAdventReward(cfg)) return { ok: false, reason: 'unsupported_reward' };
  const adv = readAdventState();
  const access = getAdventDayAccess(d, month, adv);
  if (!access.allowed) return { ok: false, reason: access.reason };
  const bucket = ensureMonthBucket(adv, month.id);
  const rec = bucket.days[String(d)];
  if (!rec || !rec.completed) return { ok: false, reason: 'not_completed' };
  if (rec.claimed) return { ok: false, reason: 'already_claimed', cfg };

  const cos = readCosmeticsState();
  const rotationId = cfg.kind === 'rotation' ? pickAdventRotationReward(month, d, cos.unlocked) : '';
  const regularIds = cfg.kind === 'rotation' ? (rotationId ? [rotationId] : []) : cfg.unlocks;
  // A multi-item window can contain both a new item and a duplicate. A
  // duplicate still earns one capsule for the window; the new item and the
  // independent annual bonus must not hide it.
  const repeatDay = cfg.kind !== 'trophy' && cfg.kind !== 'lore'
    && regularIds.some(cid => cos.unlocked.includes(cid));
  const newlyUnlocked = [];
  const claimedAt = raidNowMs();
  const unlock = cid => {
    if (cos.unlocked.includes(cid)) return;
    cos.unlocked.push(cid);
    newlyUnlocked.push(cid);
    const stamp = sanitizeAdventStamps({ [cid]: getAdventYear(new Date(claimedAt)) }, cos.unlocked);
    cos.stamps = mergeAdventStamps(cos.stamps, stamp);
  };
  for (const cid of regularIds) unlock(cid);
  // A story has no item to repeat, and a trophy day is a capsule by definition.
  // The annual bonus is independent of a repeated regular reward.
  for (const cid of cfg.bonusUnlocks || []) unlock(cid);
  if (newlyUnlocked.includes('snow_garage') && isAdventCosmeticAvailable('snow_garage', cos.souvenirs)) {
    cos.equipped.snow = true;
  }
  writeCosmeticsState(cos, { sync: false });

  const messages = [];
  const dict = adventDict();
  if (rotationId) messages.push(fmt(dict.adventRotationReceived, { name: cosmeticDisplayName(rotationId, dict) }));
  for (const id of newlyUnlocked) {
    const year = annualAdventBadgeYear(id);
    if (year) messages.push(fmt(dict.adventAnnualReceived, { year }));
  }
  let capsuleAwarded = false;
  if ((cfg.kind === 'trophy' || repeatDay || (cfg.kind === 'rotation' && !rotationId)) && !rec.trophyClaimed) {
    messages.push(grantAdventTrophyReward());
    rec.trophyClaimed = true;
    capsuleAwarded = true;
  }

  // A legendary reward is earned like any other item. It is not a souvenir
  // unless the player explicitly chooses it during the transition week.
  rec.claimed = true;
  rec.claimedAt = claimedAt;
  if (newlyUnlocked.length) {
    rec.rewardIds = [...new Set([...(rec.rewardIds || []), ...newlyUnlocked])].slice(0, 16);
    rec.rewardClaimedAt = { ...(rec.rewardClaimedAt || {}),
      ...Object.fromEntries(newlyUnlocked.map(id => [id, claimedAt])) };
  }
  bucket.days[String(d)] = rec;
  writeAdventState(adv, { sync: true });

  return {
    ok: true,
    day: d,
    cfg: { ...cfg, unlocks: [...regularIds, ...(cfg.bonusUnlocks || [])] },
    newlyUnlocked,
    capsuleAwarded,
    extraMessage: messages.join(' '),
  };
}

function dailyGiftTargetTurn(contract) {
  return Math.max(1, Math.trunc(Number(contract?.targetTurn) || DAILY_SPRINT_TARGET_TURN));
}

export function onDailyRunFinished(runState) {
  const contract = runState?.dailyContract;
  if (!contract) return null;
  // The run may be closing before S.score was refreshed with the final
  // runScore() (notably on a Daily Sprint win). Use the live score so a
  // victory never records a halved result.
  const score = Math.max(0, Math.trunc(Number(runState?.score) || 0), Math.trunc(runScore()));
  const turn = Math.max(1, Math.trunc(Number(runState.turn) || 1));
  const kills = Math.max(0, Math.trunc(Number(runState.skullsKilled) || 0));
  const won = Boolean(runState.won);
  const targetTurn = dailyGiftTargetTurn(contract);
  const completed = Boolean(won || turn >= targetTurn);

  const adv = readAdventState();
  const prevBest = adv.dailyBest[contract.date] || { score: 0, turn: 0, won: false };
  const isNewLocalBest = score > prevBest.score || (score === prevBest.score && turn > prevBest.turn);
  adv.dailyBest[contract.date] = {
    score: Math.max(prevBest.score, score),
    turn: Math.max(prevBest.turn, turn),
    won: Boolean(prevBest.won || won),
  };

  let dayNum = contract.dayNum;
  let becameClaimable = false;
  const contractMonthId = _monthFromDateStr(contract.date);
  const contractMonth = getAdventMonthById(contractMonthId);
  const windowAllowed = !dayNum || getAdventDayAccess(dayNum, contractMonth, adv).allowed;
  if (dayNum && dayNum >= 1 && dayNum <= ADVENT_TOTAL_DAYS && windowAllowed) {
    const dk = String(dayNum);
    const bucket = ensureMonthBucket(adv, contractMonthId);
    const prev = bucket.days[dk] || { bestScore: 0, bestTurn: 0, won: false, completed: false, claimed: false, claimedAt: 0, trophyClaimed: false };
    const wasCompleted = Boolean(prev.completed);
    bucket.days[dk] = {
      bestScore: Math.max(prev.bestScore, score),
      bestTurn: Math.max(prev.bestTurn, turn),
      won: Boolean(prev.won || won),
      completed: Boolean(prev.completed || completed),
      claimed: Boolean(prev.claimed),
      claimedAt: prev.claimedAt || 0,
      trophyClaimed: Boolean(prev.trophyClaimed),
      ...(prev.rewardIds?.length ? { rewardIds: prev.rewardIds } : {}),
      ...(Object.keys(prev.rewardClaimedAt || {}).length ? { rewardClaimedAt: prev.rewardClaimedAt } : {}),
    };
    becameClaimable = !wasCompleted && completed && !prev.claimed;
  }
  writeAdventState(adv, { sync: true });

  // Submit to cloud Daily Leaderboard ONLY for today's contract
  let cloudPromise = null;
  if (contract.isToday) rememberDailyTopRule(contract);
  if (contract.isToday && typeof HOOKS.submitDailyCloud === 'function') {
    cloudPromise = HOOKS.submitDailyCloud({
      daily_date: contract.date,
      class_id: contract.classId,
      // A battle started before an update keeps its original boss rules.
      daily_challenge: typeof contract.starChallenge === 'string' ? contract.starChallenge : '',
      score,
      turn,
      kills,
      won,
      finished_at: raidNowMs(),
    });
  }

  return {
    contract,
    score,
    turn,
    won,
    completed,
    becameClaimable,
    windowClosed: Boolean(dayNum && !windowAllowed),
    isNewLocalBest,
    remainingTurns: Math.max(0, targetTurn - turn),
    cloudPromise,
  };
}

export function buildGameoverDailyCard(dailyResult) {
  if (!dailyResult) return null;
  const dict = adventDict();
  const { contract, completed, won, remainingTurns, cloudPromise, windowClosed } = dailyResult;
  const card = document.createElement('div');
  card.className = 'gameover-daily-card' + (won ? ' is-gold' : completed && contract.dayNum && !windowClosed ? ' is-done' : '');
  const statusText = windowClosed ? dict.gameoverDailyWindowClosed
    : !contract.dayNum ? (won ? dict.gameoverDailyNoWindowWon : dict.gameoverDailyNoWindow)
    : won ? fmt(dict.gameoverDailyGold, { day: contract.dayNum })
    : completed ? fmt(dict.gameoverDailyDone, { day: contract.dayNum })
    : fmt(dict.gameoverDailyNeedMore, { left: remainingTurns, target: dailyGiftTargetTurn(contract) });

  card.innerHTML = `
    <div class="gdc-head"><strong>❄️ ${escapeHtml(fmt(dict.gameoverDailyTitle, { date: contract.date }))}</strong><span class="gdc-rank" hidden></span></div>
    <p class="gdc-text">${escapeHtml(statusText)}</p>
    <button type="button" class="btn secondary gdc-open-btn">${escapeHtml(dict.gameoverDailyOpenBtn)}</button>
  `;
  card.querySelector('.gdc-open-btn')?.addEventListener('click', () => {
    openAdventModal('contract', contract.dayNum || undefined, _monthFromDateStr(contract.date));
  });
  if (cloudPromise && typeof cloudPromise.then === 'function') {
    void cloudPromise.then(res => {
      if (res && res.ok && res.rank) {
        const badge = card.querySelector('.gdc-rank');
        if (badge) {
          badge.hidden = false;
          badge.textContent = fmt(res.ruleset === 'legacy' ? dict.gameoverDailyLegacyRank : dict.gameoverDailyRank,
            { rank: res.rank, total: res.total_players || res.rank });
        }
      } else if (res?.status === 404 || res?.error === 'daily_rules_unavailable' || res?.error === 'daily_rules_mismatch') {
        const note = document.createElement('p');
        note.className = 'gdc-rules-notice';
        note.textContent = res.error === 'daily_rules_mismatch' ? dict.gameoverDailyRulesMismatch : dict.gameoverDailyRulesUnavailable;
        card.querySelector('.gdc-text')?.after(note);
      }
    }).catch(() => {});
  }
  return card;
}

// --- Garage Badge Dot -------------------------------------------------------
export function hasAdventAttention() {
  const adv = readAdventState();
  const now = raidNow();
  const month = getAdventMonthFor(getTodayUtcDateStr(now));
  const { days } = getAdventMonthState(month.id, adv);
  const transition = getAdventTransition(now);
  const outgoing = transition && getAdventMonthById(transition.monthId);
  // At the start of a new season, its calendar and the outgoing catch-up
  // calendar can both contain a claimable gift.
  const months = outgoing && outgoing.id !== month.id ? [month, outgoing] : [month];
  for (const candidate of months) {
    const candidateDays = getAdventMonthState(candidate.id, adv).days;
    const maxDay = getMaxUnlockableAdventDay(now, candidate);
    for (let d = 1; d <= maxDay; d++) {
      const rec = candidateDays[String(d)];
      if (rec && rec.completed && !rec.claimed && getAdventDayAccess(d, candidate, adv, now).allowed) return true;
    }
  }
  if (transition && !readCosmeticsState().souvenirs[transition.cycle]
      && readCosmeticsState().unlocked.some(id => adventCosmeticSeason(id) === transition.season && adventCosmeticHasArrived(id, now))) return true;
  const todayDay = getTodayAdventDayNum(now);
  if (todayDay) {
    const rec = days[String(todayDay)];
    if (!rec || !rec.completed) return true;
  } else {
    const today = getTodayUtcDateStr();
    if (!adv.dailyBest[today]) return true;
  }
  return false;
}

export function updateAdventGarageBadge() {
  const btn = el('picker-advent');
  if (!btn) return;
  const dot = btn.querySelector('.advent-dot');
  const attention = hasAdventAttention();
  btn.classList.toggle('has-attention', attention);
  if (dot) dot.hidden = !attention;
}

// --- Modal UI: Advent tabs and standalone Wardrobe -------------------------
function renderRewardBanner(claimRes) {
  const banner = el('advent-reward-banner');
  if (!banner) return;
  if (!claimRes || !claimRes.ok) {
    banner.hidden = true;
    banner.innerHTML = '';
    return;
  }
  const dict = getAdventMonthStrings();
  const dayInfo = dict.days?.[claimRes.day] || ADVENT_RU.days[claimRes.day];
  const souvenirs = readCosmeticsState().souvenirs;
  const equippable = claimRes.cfg.unlocks.find(id => isAdventCosmeticAvailable(id, souvenirs) && (
    COSMETIC_RIBBONS[id] || COSMETIC_FRAMES[id] || isCosmeticBadge(id) || COSMETIC_TITLES.includes(id)
  ));
  banner.hidden = false;
  banner.innerHTML = `
    <div class="arb-head">
      <span>${claimRes.cfg.icon} <strong>${escapeHtml(fmt(dict.rewardPopupTitle, { day: claimRes.day }))}: ${escapeHtml(dayInfo?.title || '')}</strong></span>
    </div>
    <p class="arb-note">${escapeHtml(dayInfo?.note || '')}</p>
    ${claimRes.extraMessage ? `<p class="arb-extra">🎁 ${escapeHtml(claimRes.extraMessage)}</p>` : ''}
    <div class="arb-actions">
      ${equippable ? `<button type="button" class="btn arb-equip-btn">${escapeHtml(dict.rewardPopupEquip)}</button>` : ''}
      <button type="button" class="btn secondary arb-ok-btn">${escapeHtml(dict.rewardPopupOk)}</button>
    </div>
  `;
  banner.querySelector('.arb-equip-btn')?.addEventListener('click', () => {
    const cos = readCosmeticsState();
    let changed = false;
    for (const cid of claimRes.cfg.unlocks) {
      if (!cos.unlocked.includes(cid) || !isAdventCosmeticAvailable(cid, cos.souvenirs)) continue;
      if (COSMETIC_RIBBONS[cid]) { cos.equipped.ribbon = cid; changed = true; }
      else if (COSMETIC_FRAMES[cid]) {
        for (const surface of FRAME_SURFACES) {
          if (cos.equipped.frames[surface.id].on) cos.equipped.frames[surface.id].id = cid;
        }
        cos.equipped.frame = cid;
        changed = true;
      }
      else if (isCosmeticBadge(cid)) { cos.equipped.badge = cid; changed = true; }
      else if (COSMETIC_TITLES.includes(cid)) { cos.equipped.title = cid; changed = true; }
    }
    if (changed) writeCosmeticsState(cos, { sync: true });
    banner.hidden = true;
    if (claimRes.capsuleAwarded) {
      closeAdventModal();
      maybeShowCapsuleReveal();
    } else {
      renderAdventModal();
    }
  });
  banner.querySelector('.arb-ok-btn')?.addEventListener('click', () => {
    banner.hidden = true;
    if (claimRes.capsuleAwarded) {
      closeAdventModal();
      maybeShowCapsuleReveal();
    }
  });
  (banner.querySelector('.arb-equip-btn') || banner.querySelector('.arb-ok-btn'))?.focus?.({ preventScroll: true });
}

function switchAdventMonth(target) {
  if (!target || target.from > getTodayUtcDateStr()) return;
  setAdventActiveMonth(target.id);
  if (!isAdventMonthLoaded(target.id, target) && HOOKS.ensureMonthPack) {
    Promise.resolve(HOOKS.ensureMonthPack(target.id))
      .then(refreshAfterMonthPack)
      .catch(() => {});
  }
  renderAdventModal();
}

function renderAdventMonthHead(body, dict, month, monthState) {
  const claimedCount = Object.values(monthState.days).filter(r => r && r.claimed).length;
  // A cached future pack must not reveal its calendar or its rewards.
  const months = getAdventMonths().filter(m => m.from <= getTodayUtcDateStr());
  const monthIdx = months.findIndex(m => m.id === month.id);
  const prevMonth = monthIdx > 0 ? months[monthIdx - 1] : null;
  const nextMonth = monthIdx >= 0 && monthIdx < months.length - 1 ? months[monthIdx + 1] : null;
  const head = document.createElement('div');
  head.className = 'advent-grid-head';
  head.innerHTML = `
    <div class="advent-month-row">
      <button type="button" class="advent-month-nav" id="advent-month-prev"${prevMonth ? '' : ' disabled'} aria-label="${escapeHtml(dict.monthPrev || '')}">‹</button>
      <h4>${escapeHtml(dict.__monthLabel || month.label || '')} · ${escapeHtml(month.id.slice(0, 4))}</h4>
      <button type="button" class="advent-month-nav" id="advent-month-next"${nextMonth ? '' : ' disabled'} aria-label="${escapeHtml(dict.monthNext || '')}">›</button>
    </div>
    <p>${escapeHtml(fmt(dict.adventGridTitle, { claimed: claimedCount, total: ADVENT_TOTAL_DAYS }))} · ${escapeHtml(dict.adventGridHint)}</p>`;
  body.appendChild(head);
  head.querySelector('#advent-month-prev')?.addEventListener('click', () => switchAdventMonth(prevMonth));
  head.querySelector('#advent-month-next')?.addEventListener('click', () => switchAdventMonth(nextMonth));
}

function renderContractTab(body) {
  const dict = getAdventMonthStrings();
  const adv = readAdventState();
  const month = getAdventMonth();
  const monthState = getAdventMonthState(month.id, adv);
  const now = raidNow(), today = getTodayUtcDateStr(now);
  // The Daily Contract continues on dates without a numbered Advent window,
  // even when the most recent calendar has already been archived.
  if (!getTodayAdventDayNum(now)) {
    const daily = document.createElement('section');
    daily.className = 'advent-transition advent-today';
    daily.innerHTML = `<p>${escapeHtml(fmt(dict.adventTodayNoWindow, { date: today }))}</p>
      <button type="button" class="btn secondary" id="advent-today-play-btn">⚔️ ${escapeHtml(dict.adventTodayPlay)}</button>`;
    daily.querySelector('#advent-today-play-btn')?.addEventListener('click', () => {
      if (getTodayUtcDateStr() !== today || getTodayAdventDayNum()) { renderAdventModal(); return; }
      const contract = getDailyContract(today);
      closeAdventModal();
      HOOKS.startDailyGame?.(contract);
    });
    body.appendChild(daily);
  }
  const transition = getAdventTransition(now);
  if (transition) {
    const notice = document.createElement('section');
    notice.className = 'advent-transition';
    const lastMonth = getAdventMonthById(transition.monthId);
    notice.innerHTML = `<p>${escapeHtml(fmt(dict.adventTransitionHint, { date: transition.to }))}</p>
      <div class="advent-transition-actions">
        ${lastMonth && lastMonth.id !== month.id ? `<button type="button" class="btn secondary" data-catchup>${escapeHtml(dict.adventCatchupButton)}</button>` : ''}
        <button type="button" class="btn secondary" data-souvenir>${escapeHtml(dict.adventSouvenirButton)}</button>
      </div>`;
    notice.querySelector('[data-catchup]')?.addEventListener('click', () => switchAdventMonth(lastMonth));
    notice.querySelector('[data-souvenir]')?.addEventListener('click', () => {
      ADVENT_TAB = 'wardrobe';
      renderAdventModal();
      requestWardrobePacks();
    });
    body.appendChild(notice);
  }

  if (!isAdventMonthLoaded(month.id, month)) {
    renderAdventMonthHead(body, dict, month, monthState);
    const missing = document.createElement('p');
    missing.className = 'ahc-future-lock';
    missing.textContent = dict.adventPackUnavailable;
    body.appendChild(missing);
    return;
  }
  const todayDay = _monthFromDateStr(today) === month.id ? getTodayAdventDayNum(now) : null;
  const selDay = Math.max(1, Math.min(ADVENT_TOTAL_DAYS, ADVENT_SELECTED_DAY || todayDay || 1));
  ADVENT_SELECTED_DAY = selDay;
  const isSelectedTodayContract = todayDay === selDay;
  const contractDate = isSelectedTodayContract ? today : getAdventDayDateStr(selDay, month);
  const contract = getDailyContract(contractDate, selDay);
  const cls = CLASS_BY_ID[contract.classId] || CLASS_BY_ID.adventurer;
  const headSrc = CLASS_HEAD_ART[contract.classId] || CLASS_HEAD_ART.adventurer;
  const regName = RAID_REGIONS[contract.region]?.name || contract.region;
  const dayRec = monthState.days[String(selDay)] || null;
  const dayCfg = getAdventDayConfig(selDay, month);
  const dayInfo = dict.days?.[selDay] || ADVENT_RU.days[selDay];
  const access = getAdventDayAccess(selDay, month, adv, now);
  const isLoaned = !isClassUnlocked(contract.classId);
  const loc = langLocale();

  const card = document.createElement('section');
  card.className = 'advent-hero-card';
  const titleStr = isSelectedTodayContract
    ? fmt(dict.contractTodayTitle, { date: contract.date })
    : fmt(dict.contractDayTitle, { day: selDay, date: contract.date });

  let bestLineHtml = `<p class="ahc-best">${escapeHtml(dict.contractNoAttempts)}</p>`;
  if (dayRec && dayRec.bestTurn > 0) {
    bestLineHtml = `<p class="ahc-best">${escapeHtml(fmt(dict.contractBestLine, {
      score: Number(dayRec.bestScore || 0).toLocaleString(loc), turn: dayRec.bestTurn,
    }))}${dayRec.won ? ' ★' : ''}</p>`;
  }

  let ctaHtml = '';
  if (!access.allowed) {
    const message = access.reason === 'sequence' ? fmt(dict.adventSequenceLocked, { day: access.next })
      : access.reason === 'closed' ? dict.adventClosed
      : fmt(dict.adventFutureLocked, { date: contractDate });
    ctaHtml = `<div class="ahc-future-lock">🔒 ${escapeHtml(message)}</div>`;
  } else if (dayRec && dayRec.completed && !dayRec.claimed && hasUnsupportedAdventReward(dayCfg)) {
    ctaHtml = `<div class="ahc-future-lock">${escapeHtml(dict.adventRewardUpdate)}</div>
      <div class="ahc-btn-row"><button type="button" class="btn secondary ahc-play-btn" id="advent-play-btn">${escapeHtml(dict.contractReplayBtn)}</button></div>`;
  } else if (dayRec && dayRec.completed && !dayRec.claimed) {
    ctaHtml = `<div class="ahc-btn-row">
      <button type="button" class="btn ahc-claim-btn" id="advent-claim-btn">🎁 ${escapeHtml(fmt(dict.contractClaimBtn, { day: selDay }))}</button>
      <button type="button" class="btn secondary ahc-play-btn" id="advent-play-btn">${escapeHtml(dict.contractReplayBtn)}</button>
    </div>`;
  } else {
    ctaHtml = `<div class="ahc-btn-row">
      <button type="button" class="btn ahc-play-btn" id="advent-play-btn">⚔️ ${escapeHtml(dayRec?.claimed ? dict.contractReplayBtn : dict.contractLaunchBtn)}</button>
      ${dayRec?.claimed ? `<span class="ahc-claimed-pill">✓ ${escapeHtml(dict.contractClaimedTag)}</span>` : ''}
    </div>`;
  }
  card.innerHTML = `
    <div class="ahc-top">
      <img class="ahc-mech-img" src="${headSrc}" alt="" decoding="async">
      <div class="ahc-meta">
        <span class="ahc-badge">❄️ ${escapeHtml(dict.contractBadge)}</span>
        <h4>${escapeHtml(titleStr)}</h4>
        <div class="ahc-specs"><span>${escapeHtml(cls.name)}</span><span>·</span><span>${escapeHtml(regName)}</span><span>·</span><span>#${contract.seed.toString(16).slice(0, 6).toUpperCase()}</span></div>
        ${contract.star ? `<div class="ahc-star">${'★'.repeat(getAdventStarInfo(selDay, month)?.stars || 1)} ${escapeHtml((dict.starDayChallenges || {})[getAdventStarInfo(selDay, month)?.challenge || 'fast_boss'] || '')}</div>` : ''}
        ${isLoaned ? `<div class="ahc-loan">✨ ${escapeHtml(dict.contractLoanTag)}</div>` : ''}
      </div>
    </div>
    <div class="ahc-reward-preview">
      <span class="ahc-rew-ico">${dayCfg?.icon || '🎁'}</span>
      <div><strong>${escapeHtml(dayInfo?.title || '')}</strong>
        ${dayRec?.claimed ? `<p class="ahc-lore-read">${escapeHtml(dayInfo?.note || '')}</p>` : `<p class="ahc-rule">${escapeHtml(fmt(dict.contractRule, { target: dailyGiftTargetTurn(contract) }))}</p>`}
        ${dayCfg?.kind === 'rotation' && !dayRec?.claimed ? `<p class="ahc-rule">${escapeHtml(dict.adventRotationNote)}</p>` : ''}
        ${dayCfg?.bonusUnlocks?.length ? `<p class="ahc-rule">✦ ${escapeHtml(fmt(dict.adventAnnualHint, { year: month.id.slice(0, 4) }))}</p>` : ''}
      </div>
    </div>
    ${bestLineHtml}${ctaHtml}`;
  body.appendChild(card);

  card.querySelector('#advent-play-btn')?.addEventListener('click', () => {
    // Recheck on click, including if the date changed while the dialog was open.
    if (!getAdventDayAccess(selDay, month).allowed) { renderAdventModal(); return; }
    closeAdventModal();
    HOOKS.startDailyGame?.(contract);
  });
  const claimBtn = card.querySelector('#advent-claim-btn');
  claimBtn?.addEventListener('click', () => {
    if (claimBtn.disabled) return;
    claimBtn.disabled = true;
    const res = claimAdventDay(selDay, month.id);
    if (res.ok) { renderRewardBanner(res); renderAdventModal(); }
    else renderAdventModal();
  });

  renderAdventMonthHead(body, dict, month, monthState);
  const grid = document.createElement('div');
  grid.className = 'advent-grid';
  for (const cfg of getAdventDays(month)) {
    const rec = monthState.days[String(cfg.day)];
    const availability = getAdventDayAccess(cfg.day, month, adv, now);
    const claimed = Boolean(rec && rec.claimed);
    const claimable = Boolean(availability.allowed && rec?.completed && !rec.claimed);
    const cell = document.createElement('button');
    cell.type = 'button';
    cell.className = 'advent-cell'
      + (cfg.day === selDay ? ' is-selected' : '')
      + (availability.reason === 'future' ? ' is-future' : '')
      + (availability.reason === 'closed' ? ' is-closed' : '')
      + (availability.reason === 'sequence' ? ' is-sequence' : '')
      + (claimed ? ' is-claimed' : '')
      + (claimable ? ' is-claimable' : '')
      + (rec?.won ? ' is-gold' : '')
      + (cfg.day === todayDay ? ' is-today' : '');
    cell.dataset.day = String(cfg.day);
    const starInfo = getAdventStarInfo(cfg.day, month);
    cell.classList.toggle('is-star-day', Boolean(starInfo));
    const starNote = starInfo ? `<span class="ac-star-note" title="${escapeHtml(dict.starDayTitle || '')}">${'★'.repeat(starInfo.stars)} ${escapeHtml((dict.starDayChallenges || {})[starInfo.challenge] || '')}</span>` : '';
    const catchupNote = availability.catchup && !claimed ? `<span class="ac-catchup">${escapeHtml(dict.adventCatchup)}</span>` : '';
    cell.innerHTML = `<span class="ac-num">${cfg.day}</span>
      <span class="ac-ico">${!availability.allowed ? '🔒' : claimable ? '🎁' : cfg.icon}</span>
      ${rec?.won ? '<span class="ac-star" aria-hidden="true">★</span>' : claimed ? '<span class="ac-check" aria-hidden="true">✓</span>' : ''}
      ${catchupNote}${starNote}`;
    cell.addEventListener('click', () => { ADVENT_SELECTED_DAY = cfg.day; renderAdventModal(); });
    grid.appendChild(cell);
  }
  body.appendChild(grid);
}

function renderDailyTopTab(body) {
  const dict = adventDict();
  const targetDate = DAILY_TOP_DATE_MODE === 'yesterday' ? getYesterdayUtcDateStr() : getTodayUtcDateStr();
  const contract = getDailyContract(targetDate);
  const lastRule = readDailyTopHistory()[targetDate];
  const challenge = DAILY_TOP_SELECTION?.date === targetDate ? DAILY_TOP_SELECTION.challenge
    : (lastRule ?? contract.starChallenge ?? '');
  const cls = CLASS_BY_ID[contract.classId] || CLASS_BY_ID.adventurer;

  const bar = document.createElement('div');
  bar.className = 'daily-top-bar';
  bar.innerHTML = `
    <div class="dtb-switch">
      <button type="button" class="btn secondary dtb-btn${DAILY_TOP_DATE_MODE === 'today' ? ' is-active' : ''}" data-mode="today">${escapeHtml(dict.dailyTopTodayBtn)}</button>
      <button type="button" class="btn secondary dtb-btn${DAILY_TOP_DATE_MODE === 'yesterday' ? ' is-active' : ''}" data-mode="yesterday">${escapeHtml(dict.dailyTopYesterdayBtn)}</button>
    </div>
    <span class="dtb-meta">${escapeHtml(targetDate)} · ${escapeHtml(cls.name)}</span>
  `;
  bar.querySelectorAll('.dtb-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      DAILY_TOP_DATE_MODE = btn.dataset.mode === 'yesterday' ? 'yesterday' : 'today';
      DAILY_TOP_SELECTION = null;
      renderAdventModal();
    });
  });
  body.appendChild(bar);

  const ruleControls = document.createElement('div');
  ruleControls.className = 'daily-top-rules';
  ruleControls.hidden = true;
  body.appendChild(ruleControls);
  const listWrap = document.createElement('div');
  listWrap.className = 'daily-top-list';
  body.appendChild(listWrap);

  if (typeof HOOKS.fetchDailyLeaderboard !== 'function') {
    listWrap.innerHTML = `<div class="lb-state"><p>${escapeHtml(dict.dailyTopOffline)}</p></div>`;
    return;
  }

  listWrap.innerHTML = `<div class="lb-state"><p>${escapeHtml(dict.dailyTopLoading)}</p></div>`;
  const seq = ++DAILY_TOP_REQ_SEQ;
  void HOOKS.fetchDailyLeaderboard(targetDate, challenge).then(res => {
    if (seq !== DAILY_TOP_REQ_SEQ || !ADVENT_OPEN || ADVENT_TAB !== 'daily_top') return;
    if (!res || !res.ok) {
      // A very old or malformed saved rule may no longer be supported. Do not
      // trap the viewer there; the current contract is still accessible.
      if (res?.error === 'daily_rules_mismatch' && challenge !== contract.starChallenge) {
        DAILY_TOP_SELECTION = { date: targetDate, challenge: contract.starChallenge || '' };
        renderAdventModal();
        return;
      }
      const message = res?.error === 'no_cloud' ? dict.dailyTopOffline
        : (res?.status === 404 || res?.error === 'daily_rules_unavailable') ? dict.dailyTopUpdating : dict.dailyTopError;
      listWrap.innerHTML = `<div class="lb-state"><p>${escapeHtml(message)}</p></div>`;
      return;
    }
    const available = DAILY_TOP_CHALLENGES.filter(rule => Array.isArray(res.available_challenges) && res.available_challenges.includes(rule));
    if (available.length > 1) {
      const names = {
        '': dict.dailyTopRulesOrdinary, fast_boss: dict.dailyTopRulesFast,
        double_boss: dict.dailyTopRulesDouble, fast_double_boss: dict.dailyTopRulesFastDouble,
      };
      const label = document.createElement('label');
      label.textContent = dict.dailyTopRulesLabel;
      const select = document.createElement('select');
      select.className = 'daily-top-rule-select';
      select.setAttribute('aria-label', dict.dailyTopRulesLabel);
      for (const rule of available) {
        const option = document.createElement('option');
        option.value = rule;
        option.textContent = rule === lastRule ? fmt(dict.dailyTopRulesLast, { rule: names[rule] }) : names[rule];
        select.appendChild(option);
      }
      select.value = challenge;
      select.addEventListener('change', () => {
        DAILY_TOP_SELECTION = { date: targetDate, challenge: select.value };
        renderAdventModal();
      });
      label.appendChild(select);
      const hint = document.createElement('p');
      hint.textContent = res.ruleset === 'legacy' ? dict.dailyTopRulesPrevious : dict.dailyTopRulesHint;
      ruleControls.appendChild(label);
      ruleControls.appendChild(hint);
      ruleControls.hidden = false;
    }
    const entries = Array.isArray(res.entries) ? res.entries : [];
    const loc = langLocale();
    const ptsWord = tx('очк.', 'lbPts');
    listWrap.innerHTML = '';
    if (typeof HOOKS.createPilotCallsignBar === 'function') {
      const pilotBar = HOOKS.createPilotCallsignBar(res.me?.display_name || '');
      if (pilotBar) listWrap.appendChild(pilotBar);
    }
    if (res.me) {
      const meBanner = document.createElement('div');
      meBanner.className = 'lb-me-banner';
      meBanner.innerHTML = `<span>${tx('Твоё место: <strong>#{rank}</strong> <small>из {total}</small>', 'lbYourRank', { rank: res.me.rank, total: res.total_players })}</span><span><strong>${Number(res.me.score || 0).toLocaleString(loc)}</strong> ${ptsWord}</span>`;
      listWrap.appendChild(meBanner);
    }
    if (!entries.length) {
      listWrap.innerHTML += `<div class="history-empty"><span class="history-empty-ico" aria-hidden="true">❄️</span><p>${escapeHtml(dict.dailyTopEmpty)}</p></div>`;
      return;
    }
    for (const entry of entries) {
      const rank = Number(entry.rank || 0);
      const rowCls = CLASS_BY_ID[entry.class_id] || CLASS_BY_ID.adventurer;
      const headSrc = CLASS_HEAD_ART[entry.class_id] || CLASS_HEAD_ART.adventurer;
      const badgeGlyph = getCosmeticBadgeGlyph(entry.badge);
      const titleLbl = getCosmeticTitleLabel(entry.title);
      const badgeStamp = getAdventStampLabel(entry.badge_year), titleStamp = getAdventStampLabel(entry.title_year);
      const card = document.createElement('article');
      card.className = 'history-record history-run-card lb-row' + (entry.is_me ? ' is-me' : '');
      card.innerHTML = `
        <div class="hr-top">
          <span class="hr-rank${rank >= 1 && rank <= 3 ? ` rank-${rank}` : ''}">${rank}</span>
          <img class="hr-mech-img" src="${headSrc}" alt="" loading="lazy" decoding="async">
          <div class="hr-title-col">
            <div class="hr-name-row">
              ${badgeGlyph ? `<span class="lb-cos-badge">${escapeHtml(badgeGlyph)}</span>${badgeStamp ? `<span class="lb-cos-stamp">${escapeHtml(badgeStamp)}</span>` : ''}` : ''}
              <h4>${escapeHtml(entry.display_name || tx('Пилот', 'lbDefaultPilot'))}</h4>
              ${entry.is_me ? `<span class="lb-you-tag">${tx('Ты', 'lbYou')}</span>` : ''}
              ${entry.won ? `<span class="hr-tag hr-tag-win">★ 100</span>` : ''}
            </div>
            ${titleLbl ? `<div class="lb-cos-title">«${escapeHtml(titleLbl)}»${titleStamp ? ` · ${escapeHtml(titleStamp)}` : ''}</div>` : ''}
            ${getLeaderboardFrameHtml(entry)}
            <div class="hr-meta">${escapeHtml(rowCls.name)} · ${tx('Ход {turn}', 'dailyTopTurn', { turn: Number(entry.turn || 1) })}</div>
            ${getLeaderboardProfileHtml(entry)}
          </div>
          <div class="hr-score"><strong>${Number(entry.score || 0).toLocaleString(loc)}</strong><span>${ptsWord}</span></div>
        </div>
      `;
      listWrap.appendChild(card);
    }
  });
}

// Index only schedules that actually arrived; an unloaded pack must not invent
// a month and day for rewards that have not been fetched yet.
function wardrobeAdventSources() {
  const sources = new Map();
  const monthFormatter = new Intl.DateTimeFormat(langLocale(), { month: 'short', timeZone: 'UTC' });
  for (const month of getAdventMonths()) {
    if (month.from > getTodayUtcDateStr() || !isAdventMonthLoaded(month.id, month)
        || !month.rewards.every((raw, index) => raw?.day === index + 1)) continue;
    const date = new Date(`${month.id}-01T00:00:00Z`);
    const label = Number.isFinite(date.getTime())
      ? `${monthFormatter.format(date)} ${month.id.slice(0, 4)}`
      : month.id;
    for (const raw of month.rewards) {
      const day = normalizeAdventDay(raw);
      for (const id of day.unlocks) {
        if (!sources.has(id)) sources.set(id, { month: label, day: day.day });
      }
    }
  }
  return sources;
}

// --- Wardrobe: three compact tabs, no long scroll ---------------------------
let WARDROBE_TAB = 'frames'; // frames | style | profile
// «Облик» открывает окно выбора сувенира ёлки поверх вкладок: main | tree_souvenir
let WARDROBE_VIEW = 'main';
const WARDROBE_TAB_DEFS = [
  { id: 'frames', icon: '🖼️', key: 'wardrobeTabFrames', fallback: 'Рамки' },
  { id: 'style', icon: '✨', key: 'wardrobeTabStyle', fallback: 'Дуга и след' },
  { id: 'profile', icon: '🏷️', key: 'wardrobeTabProfile', fallback: 'Значки' },
];

function wardrobeTabsBar(dict, visibleTabs) {
  const bar = document.createElement('div');
  bar.className = 'wardrobe-tabs';
  bar.setAttribute('role', 'tablist');
  for (const tab of WARDROBE_TAB_DEFS) {
    if (visibleTabs && !visibleTabs.has(tab.id)) continue;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'wardrobe-tab' + (WARDROBE_TAB === tab.id ? ' is-active' : '');
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', WARDROBE_TAB === tab.id ? 'true' : 'false');
    btn.innerHTML = `<span aria-hidden="true">${tab.icon}</span>${escapeHtml(dict[tab.key] || tab.fallback)}`;
    btn.addEventListener('click', () => {
      WARDROBE_TAB = tab.id;
      renderAdventModal();
    });
    bar.appendChild(btn);
  }
  return bar;
}

// Кэш записи «убрать ёлочку» по сырой строке хранилища: гардероб и бой
// дёргают её часто, а JSON парсить каждый раз не хочется.
let _treeRetireCache = { raw: undefined, value: null };
function treeRetireRecord() {
  let raw = null;
  try { raw = profileStorage.getItem('raid:seasonal'); } catch { return null; }
  if (raw !== _treeRetireCache.raw) {
    _treeRetireCache = { raw, value: readTreeRetire(profileStorage) };
  }
  return _treeRetireCache.value;
}

const RETIRED_ADVENT_TRAILS = new Set(Object.values(REWARD_FIXES).flatMap(days => Object.values(days).map(fix => fix.old)));

function showWardrobeItem(id, cos) {
  if (RETIRED_ADVENT_TRAILS.has(id)) return cos.unlocked.includes(id);
  return adventCosmeticHasArrived(id);
}

// The wardrobe lists only cosmetics usable right now: owned, arrived and not
// archived for this season. Everything else stays out of the list entirely.
function adventUsableNow(id, cos, unlockedSet) {
  return showWardrobeItem(id, cos) && unlockedSet.has(id)
    && isAdventCosmeticAvailable(id, cos.souvenirs);
}
function trailUsableNow(tr, cos, unlockedSet, retire) {
  return adventUsableNow(tr.id, cos, unlockedSet)
    && !isTreeTrailArchived(tr.id, retire)
    && HOOKS.isValentineTrailArchived?.(tr.id) !== true;
}

function isSouvenir(id, cos) {
  return Object.values(cos.souvenirs).some(rec => rec.id === id);
}

function archivedLabel(id, dict) {
  const first = adventCosmeticFirstMonth(id);
  const month = first ? new Intl.DateTimeFormat(langLocale(), { month: 'long', day: 'numeric', timeZone: 'UTC' })
    .format(new Date(`${first}-01T00:00:00Z`)) : '';
  return fmt(dict.wardrobeArchived, { month });
}

// A row of artwork chips: the frame itself is the preview, so no description
// text is needed to tell frost from bronze.
function frameChipRow({ surface, unlockedSet, dict, sources, cos, current }) {
  const row = document.createElement('div');
  row.className = 'frame-chip-row';
  row.setAttribute('role', 'radiogroup');
  row.setAttribute('aria-label', escapeHtml(dict[`wardrobeFrameOn${surface[0].toUpperCase()}${surface.slice(1)}`] || surface));
  for (const frame of Object.values(COSMETIC_FRAMES)) {
    if (!showWardrobeItem(frame.id, cos)) continue;
    const owned = unlockedSet.has(frame.id);
    const archived = owned && !isAdventCosmeticAvailable(frame.id, cos.souvenirs);
    const locked = !owned || archived;
    if (locked) continue;
    const souvenir = isSouvenir(frame.id, cos);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'frame-chip'
      + (current.id === frame.id ? ' is-active' : '')
      + (locked ? ' is-locked' : '')
      + (archived ? ' is-archived' : '')
      + (souvenir ? ' is-souvenir' : '');
    btn.disabled = locked;
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-checked', current.id === frame.id ? 'true' : 'false');
    const frameName = dict.frames?.[frame.id] || frame.id;
    // A restricted frame must say why it is not available: a dimmed tile with
    // no text is a dead end, and the frames row had no explanation at all.
    const unlockText = archived ? archivedLabel(frame.id, dict) : locked ? chipLabelUnlock(frame.id, dict, sources) : '';
    btn.title = unlockText ? `${frameName} — ${unlockText}` : frameName;
    btn.dataset.frameId = frame.id;
    btn.innerHTML = `<span class="frame-chip-art" style="background-image:var(${frame.artVar})"></span>`
      + `<span class="frame-chip-name">${escapeHtml(frameName)}</span>`
      + (owned && cos.stamps[frame.id] ? `<span class="cosmetic-stamp">${escapeHtml(getAdventStampLabel(cos.stamps[frame.id]))}</span>` : '')
      + (locked ? `<span class="frame-chip-unlock">${escapeHtml(unlockText)}</span>` : '')
      + (souvenir ? `<span class="frame-chip-souvenir">${escapeHtml(dict.wardrobeSouvenirTag)}</span>` : '');
    btn.addEventListener('click', () => {
      setSurfaceFrame(surface, { id: frame.id });
      renderAdventModal();
    });
    row.appendChild(btn);
  }
  // "None" chip: an empty slot is a valid choice on every surface.
  const none = document.createElement('button');
  none.type = 'button';
  none.className = 'frame-chip is-none' + (current.id ? '' : ' is-active');
  none.setAttribute('role', 'radio');
  none.setAttribute('aria-checked', current.id ? 'false' : 'true');
  none.title = dict.wardrobeFrameNone || 'Без рамки';
  none.innerHTML = `<span class="frame-chip-art">∅</span>`
    + `<span class="frame-chip-name">${escapeHtml(dict.wardrobeFrameNone || 'Без рамки')}</span>`;
  none.addEventListener('click', () => {
    setSurfaceFrame(surface, { id: '' });
    renderAdventModal();
  });
  row.appendChild(none);
  return row;
}

function surfaceSwitchRow(surface, rec, dict, unlockedSet, framesAvailable) {
  const row = document.createElement('div');
  row.className = 'frame-surface-head';
  const label = dict[`wardrobeFrameOn${surface[0].toUpperCase()}${surface.slice(1)}`] || surface;
  const hint = dict[`wardrobeFrameOn${surface[0].toUpperCase()}${surface.slice(1)}Hint`] || '';
  row.innerHTML = `
    <label class="wardrobe-toggle-row wardrobe-toggle-compact">
      <input type="checkbox" role="switch" ${rec.on ? 'checked' : ''} ${framesAvailable ? '' : 'disabled'}>
      <div><strong>${escapeHtml(label)}</strong><small>${escapeHtml(hint)}</small></div>
    </label>`;
  row.querySelector('input')?.addEventListener('change', e => {
    setSurfaceFrame(surface, { on: e.target.checked });
    renderAdventModal();
  });
  return row;
}

function renderFramesTab(body, ctx) {
  const { dict, unlockedSet, sources, cos } = ctx;
  const frames = cos.equipped.frames;
  const anyUnlocked = Object.values(COSMETIC_FRAMES).some(f => adventUsableNow(f.id, cos, unlockedSet));
  if (!anyUnlocked) return;
  const intro = document.createElement('p');
  intro.className = 'wardrobe-intro';
  intro.textContent = dict.wardrobeFramesIntro || ADVENT_RU.wardrobeFramesIntro;
  body.appendChild(intro);

  for (const surface of FRAME_SURFACES) {
    const card = document.createElement('div');
    card.className = 'wardrobe-section wardrobe-surface';
    card.appendChild(surfaceSwitchRow(surface.id, frames[surface.id], dict, unlockedSet, anyUnlocked));
    card.appendChild(frameChipRow({
      surface: surface.id,
      unlockedSet,
      dict,
      sources,
      cos,
      current: frames[surface.id],
    }));
    body.appendChild(card);
  }
}

// Only the seasonal event's real rewards get its label. A missing pack is not
// evidence that any other locked item came from the tree.
function chipLabelUnlock(id, dict, sources) {
  const source = sources.get(id);
  if (source) return fmt(dict.wardrobeLockedAdvent || ADVENT_RU.wardrobeLockedAdvent, source);
  if (HOOKS.isTreeReward?.(id)) return dict.wardrobeLockedEvent || ADVENT_RU.wardrobeLockedEvent;
  if (HOOKS.isValentineReward?.(id)) return dict.wardrobeLockedValentine || ADVENT_RU.wardrobeLockedValentine;
  return dict.wardrobeLockedUnknown || ADVENT_RU.wardrobeLockedUnknown;
}

function styleChip({ id, label, glyph, swatch, active, locked, archived, souvenir, souvenirText, unlockText, stamp }) {
  const btn = document.createElement('button');
  btn.type = 'button';
  // A trail marker is a full SVG sample: give it its own full-width row shape.
  const isTrailSample = typeof glyph === 'string' && glyph.includes('trail-sample');
  btn.className = 'style-chip' + (active ? ' is-active' : '') + (locked ? ' is-locked' : '')
    + (archived ? ' is-archived' : '') + (souvenir ? ' is-souvenir' : '')
    + (isTrailSample ? ' is-trail-chip' : '');
  btn.disabled = locked;
  if (id) btn.dataset.cosmeticId = id;
  if (locked && unlockText) btn.title = unlockText;
  const marker = glyph || (swatch ? `<span class="style-chip-swatch" style="background:${swatch}"></span>` : '');
  btn.innerHTML = `${marker ? `<span aria-hidden="true">${marker}</span>` : ''}<span class="style-chip-label">${escapeHtml(label)}</span>`
    + (stamp ? `<span class="cosmetic-stamp">${escapeHtml(stamp)}</span>` : '')
    + (locked && unlockText ? `<span class="style-chip-unlock">${escapeHtml(unlockText)}</span>` : '')
    + (souvenir ? `<span class="style-chip-souvenir">${escapeHtml(souvenirText)}</span>` : '');
  return btn;
}

function renderStyleTab(body, ctx) {
  const { dict, cos, unlockedSet, sources } = ctx;
  const trailRow = document.createElement('div');
  trailRow.className = 'wardrobe-section';
  trailRow.innerHTML = `<h4>🎇 ${escapeHtml(dict.wardrobeTrailSection || ADVENT_RU.wardrobeTrailSection)}</h4>`;
  const trailChips = document.createElement('div');
  trailChips.className = 'style-chip-row';
  const noneTrail = styleChip({
    id: '', label: dict.wardrobeDefault, glyph: '✨',
    active: !cos.equipped.trail, locked: false,
  });
  noneTrail.addEventListener('click', () => {
    equipCosmetic('trail', '');
    renderAdventModal();
  });
  trailChips.appendChild(noneTrail);
  const retire = treeRetireRecord();
  const treeSouvenir = treeSouvenirId(retire);
  let trailCount = 0;
  for (const tr of Object.values(COSMETIC_TRAILS)) {
    if (!showWardrobeItem(tr.id, cos)) continue;
    const owned = unlockedSet.has(tr.id);
    const adventArchived = owned && !isAdventCosmeticAvailable(tr.id, cos.souvenirs);
    const treeArchived = owned && isTreeTrailArchived(tr.id, retire);
    const valentineArchived = owned && HOOKS.isValentineTrailArchived?.(tr.id) === true;
    const archived = adventArchived || treeArchived || valentineArchived;
    const locked = !owned || archived;
    if (locked) continue;
    const btn = styleChip({
      id: tr.id,
      label: dict.trails?.[tr.id] || ADVENT_RU.trails?.[tr.id] || tr.id,
      glyph: tr.sample || tr.glyph || '✨',
      active: cos.equipped.trail === tr.id,
      stamp: owned ? getAdventStampLabel(cos.stamps[tr.id]) : '',
      locked, archived, souvenir: isSouvenir(tr.id, cos) || tr.id === treeSouvenir, souvenirText: dict.wardrobeSouvenirTag,
      unlockText: archived
        ? (valentineArchived ? (dict.wardrobeValentineArchiveNote || 'Архив ивента · только просмотр')
          : treeArchived && !adventArchived ? (dict.wardrobeTreeArchiveNote || 'Archive') : archivedLabel(tr.id, dict))
        : locked ? chipLabelUnlock(tr.id, dict, sources) : '',
    });
    if (!locked) {
      btn.addEventListener('click', () => {
        equipCosmetic('trail', tr.id);
        renderAdventModal();
      });
    }
    trailChips.appendChild(btn);
    trailCount += 1;
  }
  if (trailCount > 0) {
    trailRow.appendChild(trailChips);
    body.appendChild(trailRow);
  }

  const ribbonRow = document.createElement('div');
  ribbonRow.className = 'wardrobe-section';
  ribbonRow.innerHTML = `<h4>✨ ${escapeHtml(dict.wardrobeRibbonSection)}</h4>`;
  const ribbonChips = document.createElement('div');
  ribbonChips.className = 'style-chip-row';
  const noneRibbon = styleChip({
    id: '', label: dict.wardrobeDefault,
    swatch: 'linear-gradient(90deg,#6eeaff,#ffd660,#d482ff)', active: !cos.equipped.ribbon, locked: false,
  });
  noneRibbon.addEventListener('click', () => {
    equipCosmetic('ribbon', '');
    renderAdventModal();
  });
  ribbonChips.appendChild(noneRibbon);
  let ribbonCount = 0;
  for (const r of Object.values(COSMETIC_RIBBONS)) {
    if (!showWardrobeItem(r.id, cos)) continue;
    const owned = unlockedSet.has(r.id);
    const archived = owned && !isAdventCosmeticAvailable(r.id, cos.souvenirs);
    const locked = !owned || archived;
    if (locked) continue;
    const btn = styleChip({
      id: r.id,
      label: dict.ribbons?.[r.id] || r.id,
      swatch: r.swatch,
      active: cos.equipped.ribbon === r.id,
      stamp: owned ? getAdventStampLabel(cos.stamps[r.id]) : '',
      locked, archived, souvenir: isSouvenir(r.id, cos), souvenirText: dict.wardrobeSouvenirTag,
      unlockText: archived ? archivedLabel(r.id, dict) : locked ? chipLabelUnlock(r.id, dict, sources) : '',
    });
    if (!locked) {
      btn.addEventListener('click', () => {
        equipCosmetic('ribbon', r.id);
        renderAdventModal();
      });
    }
    ribbonChips.appendChild(btn);
    ribbonCount += 1;
  }
  if (ribbonCount > 0) {
    ribbonRow.appendChild(ribbonChips);
    body.appendChild(ribbonRow);
  }
}

function renderProfileTab(body, ctx) {
  const { dict, cos, unlockedSet, sources } = ctx;
  const badgeRow = document.createElement('div');
  badgeRow.className = 'wardrobe-section';
  badgeRow.innerHTML = `<h4>🏅 ${escapeHtml(dict.wardrobeBadgeSection)}</h4>`;
  const badgeChips = document.createElement('div');
  badgeChips.className = 'style-chip-row';
  const noneBadge = styleChip({ id: '', label: dict.wardrobeDefault, glyph: '—', active: !cos.equipped.badge, locked: false });
  noneBadge.addEventListener('click', () => {
    equipCosmetic('badge', '');
    renderAdventModal();
  });
  badgeChips.appendChild(noneBadge);
  const annualIds = cos.unlocked.filter(id => annualAdventBadgeYear(id));
  const now = raidNow();
  if (now.getUTCMonth() === 11 && now.getUTCFullYear() >= 2026) annualIds.push(`badge_advent_${now.getUTCFullYear()}`);
  const badges = [...Object.values(COSMETIC_BADGES), ...[...new Set(annualIds)].map(id => ({ id, glyph: getCosmeticBadgeGlyph(id) }))];
  let badgeCount = 0;
  for (const b of badges) {
    if (!showWardrobeItem(b.id, cos)) continue;
    const owned = unlockedSet.has(b.id);
    const archived = owned && !isAdventCosmeticAvailable(b.id, cos.souvenirs);
    const locked = !owned || archived;
    if (locked) continue;
    const btn = styleChip({
      id: b.id,
      label: getCosmeticBadgeLabel(b.id),
      glyph: b.glyph,
      active: cos.equipped.badge === b.id,
      stamp: owned ? getAdventStampLabel(cos.stamps[b.id]) : '',
      locked, archived, souvenir: isSouvenir(b.id, cos) || b.id === treeSouvenirId(treeRetireRecord()), souvenirText: dict.wardrobeSouvenirTag,
      unlockText: archived ? archivedLabel(b.id, dict) : locked && annualAdventBadgeYear(b.id)
        ? fmt(dict.adventAnnualHint, { year: annualAdventBadgeYear(b.id) }) : locked ? chipLabelUnlock(b.id, dict, sources) : '',
    });
    if (!locked) {
      btn.addEventListener('click', () => {
        equipCosmetic('badge', b.id);
        renderAdventModal();
      });
    }
    badgeChips.appendChild(btn);
    badgeCount += 1;
  }
  if (badgeCount > 0) {
    badgeRow.appendChild(badgeChips);
    body.appendChild(badgeRow);
  }

  const titleRow = document.createElement('div');
  titleRow.className = 'wardrobe-section';
  titleRow.innerHTML = `<h4>🏷️ ${escapeHtml(dict.wardrobeTitleSection)}</h4>`;
  const titleChips = document.createElement('div');
  titleChips.className = 'style-chip-row';
  const noneTitle = styleChip({ id: '', label: dict.wardrobeDefault, active: !cos.equipped.title, locked: false });
  noneTitle.addEventListener('click', () => {
    equipCosmetic('title', '');
    renderAdventModal();
  });
  titleChips.appendChild(noneTitle);
  let titleCount = 0;
  for (const tid of COSMETIC_TITLES) {
    if (!showWardrobeItem(tid, cos)) continue;
    const owned = unlockedSet.has(tid);
    const archived = owned && !isAdventCosmeticAvailable(tid, cos.souvenirs);
    const locked = !owned || archived;
    if (locked) continue;
    const btn = styleChip({
      id: tid,
      label: dict.titles?.[tid] || tid,
      active: cos.equipped.title === tid,
      stamp: owned ? getAdventStampLabel(cos.stamps[tid]) : '',
      locked, archived, souvenir: isSouvenir(tid, cos), souvenirText: dict.wardrobeSouvenirTag,
      unlockText: archived ? archivedLabel(tid, dict) : locked ? chipLabelUnlock(tid, dict, sources) : '',
    });
    if (!locked) {
      btn.addEventListener('click', () => {
        equipCosmetic('title', tid);
        renderAdventModal();
      });
    }
    titleChips.appendChild(btn);
    titleCount += 1;
  }
  if (titleCount > 0) {
    titleRow.appendChild(titleChips);
    body.appendChild(titleRow);
  }
}

// Atmosphere (snow, music, bells) lives at the bottom of every tab: it is a
// setting, not a cosmetic, and it must not cost its own panel navigation.
function renderAtmosphereSection(body, ctx) {
  const { dict, cos, unlockedSet } = ctx;
  const now = raidNow();
  const snowOwned = unlockedSet.has('snow_garage');
  const winterNow = isWinterMonth(now);
  // Зимой снег доступен всем, поэтому строка открыта и без адвент-подарка.
  const snowUnlocked = snowAllowed(cos, now);
  const wrap = document.createElement('div');
  wrap.className = 'wardrobe-atmosphere';
  wrap.innerHTML = `<h4 class="wardrobe-atmosphere-title">${escapeHtml(dict.wardrobeAtmosphere || ADVENT_RU.wardrobeAtmosphere)}</h4>`;

  if (snowUnlocked) {
    const snowRow = document.createElement('label');
    snowRow.className = 'wardrobe-toggle-row wardrobe-toggle-compact';
    snowRow.innerHTML = `
      <input type="checkbox" role="switch" id="wardrobe-snow-toggle" ${cos.equipped.snow ? 'checked' : ''}>
      <div><strong>❄️ ${escapeHtml(dict.wardrobeSnowLabel)}${isSouvenir('snow_garage', cos) ? ` · ${escapeHtml(dict.wardrobeSouvenirTag)}` : ''}</strong><small>${escapeHtml(snowOwned ? dict.wardrobeSnowHint : dict.wardrobeSnowWinterHint)}</small></div>`;
    snowRow.querySelector('#wardrobe-snow-toggle')?.addEventListener('change', e => {
      equipCosmetic('snow', Boolean(e.target.checked));
    });
    wrap.appendChild(snowRow);
  }

  // «Зимняя музыка» — общая зимняя тема: её тумблер живёт, пока Адвент в зимнем
  // сезоне (декабрь–февраль), и уходит с переходом на весенний (с 1 марта).
  const hasWinterTrack = winterNow
    && (typeof HOOKS.hasWinterMusicTrack === 'function' ? HOOKS.hasWinterMusicTrack() : true);
  if (hasWinterTrack) {
    const winterActive = (typeof HOOKS.getMusicTheme === 'function' ? HOOKS.getMusicTheme() : 'default') === 'winter';
    const row = document.createElement('label');
    row.className = 'wardrobe-toggle-row wardrobe-toggle-compact';
    row.innerHTML = `
      <input type="checkbox" role="switch" id="wardrobe-winter-music-toggle" ${winterActive ? 'checked' : ''}>
      <div><strong>🎵 ${escapeHtml(dict.winterMusicBtnLabel)}</strong><small>${escapeHtml(dict.winterMusicWardrobeHint)}</small></div>`;
    row.querySelector('#wardrobe-winter-music-toggle')?.addEventListener('change', e => {
      toggleWinterMusicTheme(Boolean(e.target.checked));
    });
    wrap.appendChild(row);
  }

  // «Колокольчики» — тема ивента «Ёлка»: с 1 февраля тумблера больше нет.
  const hasNewYearTrack = !isTreeEventOver(now.getTime())
    && (typeof HOOKS.hasNewYearMusicTrack === 'function' ? HOOKS.hasNewYearMusicTrack() : false);
  if (hasNewYearTrack) {
    const newYearActive = (typeof HOOKS.getMusicTheme === 'function' ? HOOKS.getMusicTheme() : 'default') === 'newyear';
    const row = document.createElement('label');
    row.className = 'wardrobe-toggle-row wardrobe-toggle-compact';
    row.innerHTML = `
      <input type="checkbox" role="switch" id="wardrobe-newyear-music-toggle" ${newYearActive ? 'checked' : ''}>
      <div><strong>🔔 ${escapeHtml(dict.newYearMusicBtnLabel)}</strong><small>${escapeHtml(dict.newYearMusicWardrobeHint)}</small></div>`;
    row.querySelector('#wardrobe-newyear-music-toggle')?.addEventListener('change', e => {
      toggleWardrobeNewYearMusicTheme(Boolean(e.target.checked));
    });
    wrap.appendChild(row);
  }
  if (wrap.querySelector('.wardrobe-toggle-row')) body.appendChild(wrap);
}

function cosmeticDisplayName(id, dict) {
  if (id === 'snow_garage') return dict.wardrobeSnowLabel;
  if (COSMETIC_FRAMES[id]) return `${dict.wardrobeItemFrame} · ${dict.frames?.[id] || id}`;
  if (COSMETIC_RIBBONS[id]) return `${dict.wardrobeItemRibbon} · ${dict.ribbons?.[id] || id}`;
  if (isCosmeticBadge(id)) return `${dict.wardrobeItemBadge} · ${getCosmeticBadgeLabel(id)}`;
  if (COSMETIC_TITLES.includes(id)) return `${dict.wardrobeItemTitle} · ${dict.titles?.[id] || id}`;
  return id;
}

function renderSouvenirPanel(body, cos, dict) {
  const panel = document.createElement('section');
  panel.className = 'wardrobe-souvenir';
  const heading = document.createElement('h4');
  heading.textContent = `🎖️ ${dict.wardrobeSouvenirTitle}`;
  panel.appendChild(heading);
  const text = document.createElement('p');
  const transition = getAdventTransition();
  const chosen = transition && cos.souvenirs[transition.cycle];
  text.textContent = !transition ? dict.wardrobeSouvenirOff
    : chosen ? fmt(dict.wardrobeSouvenirChosen, { name: cosmeticDisplayName(chosen.id, dict) })
    : fmt(dict.wardrobeSouvenirPrompt, { date: transition.to });
  panel.appendChild(text);
  if (transition && !chosen) {
    const eligible = cos.unlocked.filter(id => adventCosmeticSeason(id) === transition.season
      && adventCosmeticHasArrived(id));
    if (!eligible.length) {
      const empty = document.createElement('p');
      empty.textContent = dict.wardrobeSouvenirEmpty;
      panel.appendChild(empty);
    } else {
      const select = document.createElement('select');
      select.id = 'wardrobe-souvenir-select';
      select.setAttribute('aria-label', dict.wardrobeSouvenirPlaceholder);
      const placeholder = document.createElement('option');
      placeholder.value = '';
      placeholder.textContent = dict.wardrobeSouvenirPlaceholder;
      select.appendChild(placeholder);
      for (const id of eligible) {
        const option = document.createElement('option');
        option.value = id;
        option.textContent = cosmeticDisplayName(id, dict);
        select.appendChild(option);
      }
      const confirm = document.createElement('button');
      confirm.type = 'button';
      confirm.id = 'wardrobe-souvenir-confirm';
      confirm.className = 'btn';
      confirm.textContent = dict.wardrobeSouvenirConfirm;
      confirm.disabled = true;
      select.addEventListener('change', () => { confirm.disabled = !select.value; });
      confirm.addEventListener('click', () => {
        if (select.value) chooseAdventSouvenir(select.value);
        renderAdventModal();
      });
      panel.appendChild(select);
      panel.appendChild(confirm);
    }
  }
  body.appendChild(panel);
}

// --- Ёлка после ивента: следы в архиве, сувенир выбирается без срока --------
// Добровольная «Убрать ёлочку» писала сувенир сразу; авто-архив с 1 февраля
// сувенир не назначает, поэтому выбор живёт отдельным окном в «Облике».
function treeSouvenirPickable(cos) {
  const retire = treeRetireRecord();
  if (!retire || retire.souvenirKind) return null;
  const owned = TREE_TRAIL_IDS.filter(id => cos.unlocked.includes(id));
  return owned.length ? { retire, owned } : null;
}

function treeSouvenirName(id, dict) {
  return dict.trails?.[id] || ADVENT_RU.trails?.[id] || id;
}

function renderTreeSouvenirEntry(body, cos, dict) {
  if (!treeSouvenirPickable(cos)) return;
  const panel = document.createElement('section');
  panel.className = 'wardrobe-souvenir';
  const heading = document.createElement('h4');
  heading.textContent = `🎄 ${dict.wardrobeTreeSouvenirTitle}`;
  const text = document.createElement('p');
  text.textContent = dict.wardrobeTreeSouvenirEntryHint;
  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'btn';
  open.id = 'wardrobe-tree-souvenir-open';
  open.textContent = dict.wardrobeTreeSouvenirOpen;
  open.addEventListener('click', () => { WARDROBE_VIEW = 'tree_souvenir'; renderAdventModal(); });
  panel.append(heading, text, open);
  body.appendChild(panel);
}

// --- Валентинки после ивента: выбор сувенира живёт в «Облике» -------------
// Запись появляется только когда есть что выбирать; само окно выбора гейтится
// внутри valentine_event (пустое окно не открывается ниоткуда).
function valentineSouvenirPickable() {
  if (!HOOKS.valentineSouvenirPending || !HOOKS.openValentineSouvenir) return null;
  return HOOKS.valentineSouvenirPending() ? true : null;
}

function renderValentineSouvenirEntry(body, dict) {
  if (!valentineSouvenirPickable()) return;
  const panel = document.createElement('section');
  panel.className = 'wardrobe-souvenir';
  const heading = document.createElement('h4');
  heading.textContent = `💌 ${dict.wardrobeValentineSouvenirTitle}`;
  const text = document.createElement('p');
  text.textContent = dict.wardrobeValentineSouvenirEntryHint;
  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'btn';
  open.id = 'wardrobe-valentine-souvenir-open';
  open.textContent = dict.wardrobeValentineSouvenirOpen;
  open.addEventListener('click', () => { closeAdventModal(); HOOKS.openValentineSouvenir(); });
  panel.append(heading, text, open);
  body.appendChild(panel);
}

// --- Весна после ивента: выбор сувенира живёт в «Облике» -------------------
// Запись появляется только когда есть что выбирать; само окно выбора гейтится
// внутри spring_event (пустое окно не открывается ниоткуда).
function springSouvenirPickable() {
  if (!HOOKS.springSouvenirPending || !HOOKS.openSpringSouvenir) return null;
  return HOOKS.springSouvenirPending() ? true : null;
}

function renderSpringSouvenirEntry(body, dict) {
  if (!springSouvenirPickable()) return;
  const panel = document.createElement('section');
  panel.className = 'wardrobe-souvenir';
  const heading = document.createElement('h4');
  heading.textContent = `🌸 ${dict.wardrobeSpringSouvenirTitle}`;
  const text = document.createElement('p');
  text.textContent = dict.wardrobeSpringSouvenirEntryHint;
  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'btn';
  open.id = 'wardrobe-spring-souvenir-open';
  open.textContent = dict.wardrobeSpringSouvenirOpen;
  open.addEventListener('click', () => { closeAdventModal(); HOOKS.openSpringSouvenir(); });
  panel.append(heading, text, open);
  body.appendChild(panel);
}

// --- Дача после ивента: выбор сувенира живёт в «Облике» -------------------
// Запись появляется только когда есть что выбирать; само окно выбора гейтится
// внутри dacha_event (пустое окно не открывается ниоткуда).
function dachaSouvenirPickable() {
  if (!HOOKS.dachaSouvenirPending || !HOOKS.openDachaSouvenir) return null;
  return HOOKS.dachaSouvenirPending() ? true : null;
}

function renderDachaSouvenirEntry(body, dict) {
  if (!dachaSouvenirPickable()) return;
  const panel = document.createElement('section');
  panel.className = 'wardrobe-souvenir';
  const heading = document.createElement('h4');
  heading.textContent = `🔥 ${dict.wardrobeDachaSouvenirTitle}`;
  const text = document.createElement('p');
  text.textContent = dict.wardrobeDachaSouvenirEntryHint;
  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'btn';
  open.id = 'wardrobe-dacha-souvenir-open';
  open.textContent = dict.wardrobeDachaSouvenirOpen;
  open.addEventListener('click', () => { closeAdventModal(); HOOKS.openDachaSouvenir(); });
  panel.append(heading, text, open);
  body.appendChild(panel);
}

function renderTreeSouvenirView(body, dict) {
  const cos = readCosmeticsState();
  const retire = treeRetireRecord();
  const picked = retire?.souvenirKind === 'trail' ? retire.souvenirId : '';
  const panel = document.createElement('section');
  panel.className = 'wardrobe-souvenir';
  // Заголовок окна уже называет сувенир события — внутри он не повторяется.
  const text = document.createElement('p');
  text.textContent = picked
    ? fmt(dict.wardrobeTreeSouvenirDone, { name: treeSouvenirName(picked, dict) })
    : dict.wardrobeTreeSouvenirHint;
  panel.appendChild(text);
  const owned = TREE_TRAIL_IDS.filter(id => cos.unlocked.includes(id));
  const options = document.createElement('div');
  options.className = 'wardrobe-tree-souvenir-options';
  for (const id of owned) {
    const name = treeSouvenirName(id, dict);
    if (picked || !HOOKS.chooseTreeSouvenir) {
      if (id === picked) continue;
      const row = document.createElement('span');
      row.className = 'wardrobe-tree-souvenir-archived';
      row.textContent = fmt(dict.wardrobeTreeSouvenirOther, { name });
      options.appendChild(row);
      continue;
    }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn';
    btn.dataset.treeSouvenirId = id;
    btn.textContent = fmt(dict.wardrobeTreeSouvenirPick, { name });
    btn.addEventListener('click', () => {
      if (HOOKS.chooseTreeSouvenir('trail', id)) renderAdventModal();
    });
    options.appendChild(btn);
  }
  panel.appendChild(options);
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'btn secondary';
  close.id = 'wardrobe-tree-souvenir-close';
  close.textContent = dict.wardrobeTreeSouvenirClose;
  close.addEventListener('click', () => { WARDROBE_VIEW = 'main'; renderAdventModal(); });
  panel.appendChild(close);
  body.appendChild(panel);
}

function wardrobeVisibleTabs(ctx) {
  const { cos, unlockedSet } = ctx;
  const visible = new Set();
  if (Object.values(COSMETIC_FRAMES).some(frame => adventUsableNow(frame.id, cos, unlockedSet))) visible.add('frames');
  const retire = treeRetireRecord();
  if (Object.values(COSMETIC_TRAILS).some(tr => trailUsableNow(tr, cos, unlockedSet, retire))
    || Object.values(COSMETIC_RIBBONS).some(r => adventUsableNow(r.id, cos, unlockedSet))) visible.add('style');
  const annualIds = cos.unlocked.filter(id => annualAdventBadgeYear(id));
  const now = raidNow();
  if (now.getUTCMonth() === 11 && now.getUTCFullYear() >= 2026) annualIds.push(`badge_advent_${now.getUTCFullYear()}`);
  const badges = [...Object.values(COSMETIC_BADGES), ...[...new Set(annualIds)].map(id => ({ id }))];
  if (badges.some(b => adventUsableNow(b.id, cos, unlockedSet))
    || COSMETIC_TITLES.some(id => adventUsableNow(id, cos, unlockedSet))) visible.add('profile');
  return visible;
}

function renderWardrobeTab(body) {
  const dict = adventDict();
  const cos = getActiveCosmeticsState();
  const ctx = { dict, cos, unlockedSet: new Set(cos.unlocked), sources: wardrobeAdventSources() };

  const intro = document.createElement('p');
  intro.className = 'wardrobe-intro';
  intro.textContent = dict.wardrobeIntro;
  body.appendChild(intro);
  renderSouvenirPanel(body, cos, dict);
  renderTreeSouvenirEntry(body, cos, dict);
  renderValentineSouvenirEntry(body, dict);
  renderSpringSouvenirEntry(body, dict);
  renderDachaSouvenirEntry(body, dict);
  const visibleTabs = wardrobeVisibleTabs(ctx);
  if (!visibleTabs.has(WARDROBE_TAB)) {
    WARDROBE_TAB = WARDROBE_TAB_DEFS.find(tab => visibleTabs.has(tab.id))?.id || 'frames';
  }
  const tabsBar = wardrobeTabsBar(dict, visibleTabs);
  if (tabsBar.children.length) body.appendChild(tabsBar);
  if (WARDROBE_TAB === 'style') renderStyleTab(body, ctx);
  else if (WARDROBE_TAB === 'profile') renderProfileTab(body, ctx);
  else renderFramesTab(body, ctx);
  renderAtmosphereSection(body, ctx);
}

// Packs can arrive while the player is browsing. Update only the hints instead
// of rebuilding the tab, which would reset its focus and scroll position.
function refreshWardrobeUnlockHints() {
  if (!ADVENT_OPEN || ADVENT_TAB !== 'wardrobe') return;
  const body = el('advent-body');
  if (!body) return;
  const dict = adventDict();
  const sources = wardrobeAdventSources();
  for (const btn of body.querySelectorAll('.style-chip.is-locked[data-cosmetic-id], .frame-chip.is-locked[data-frame-id]')) {
    const id = btn.dataset.cosmeticId || btn.dataset.frameId;
    const text = btn.classList.contains('is-archived') ? archivedLabel(id, dict)
      : annualAdventBadgeYear(id) ? fmt(dict.adventAnnualHint, { year: annualAdventBadgeYear(id) })
      : chipLabelUnlock(id, dict, sources);
    const hint = btn.querySelector('.style-chip-unlock, .frame-chip-unlock');
    if (hint) hint.textContent = text;
    btn.title = btn.dataset.frameId ? `${btn.querySelector('.frame-chip-name')?.textContent || id} — ${text}` : text;
  }
}

let WARDROBE_PACK_REQUEST = null;
function requestWardrobePacks() {
  if (!HOOKS.ensureWardrobePacks || WARDROBE_PACK_REQUEST) return;
  WARDROBE_PACK_REQUEST = Promise.resolve()
    .then(() => HOOKS.ensureWardrobePacks(refreshWardrobeUnlockHints))
    .catch(() => {}) // Offline: keep the honest unknown-source label.
    .finally(() => { WARDROBE_PACK_REQUEST = null; });
}

function refreshAfterMonthPack() {
  if (!ADVENT_OPEN) return;
  if (ADVENT_TAB === 'wardrobe') refreshWardrobeUnlockHints();
  else renderAdventModal();
}

// Музыка сезона не должна играть, когда её тумблер уже убран: «Колокольчики»
// живут до 1 февраля, «Зимняя музыка» — до перехода Адвента на весну.
export function enforceSeasonalMusicWindow(now = raidNow()) {
  const theme = typeof HOOKS.getMusicTheme === 'function' ? HOOKS.getMusicTheme() : 'default';
  if (theme === 'default') return false;
  const expired = theme === 'winter' ? !isWinterMonth(now)
    : theme === 'newyear' ? isTreeEventOver(now.getTime()) : false;
  if (!expired) return false;
  HOOKS.setMusicTheme?.('default', { autoplay: false, enableIfMuted: false });
  return true;
}

export function syncAdventWinterMusicButton() {
  const btn = el('advent-winter-music-btn');
  if (!btn) return;
  const hasTrack = isWinterMonth()
    && (typeof HOOKS.hasWinterMusicTrack === 'function' ? HOOKS.hasWinterMusicTrack() : true);
  btn.hidden = !hasTrack || ADVENT_TAB === 'wardrobe';
  if (!hasTrack) return;
  const active = (typeof HOOKS.getMusicTheme === 'function' ? HOOKS.getMusicTheme() : 'default') === 'winter';
  const dict = adventDict();
  btn.classList.toggle('is-active', active);
  btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  const lbl = el('advent-winter-music-label');
  const pill = el('advent-winter-music-pill');
  if (lbl) lbl.textContent = dict.winterMusicBtnLabel;
  if (pill) pill.textContent = active ? dict.winterMusicOn : dict.winterMusicOff;
  const wardrobeToggle = el('wardrobe-winter-music-toggle');
  if (wardrobeToggle) wardrobeToggle.checked = active;
  const nyActive = (typeof HOOKS.getMusicTheme === 'function' ? HOOKS.getMusicTheme() : 'default') === 'newyear';
  const nyWardrobeToggle = el('wardrobe-newyear-music-toggle');
  if (nyWardrobeToggle) nyWardrobeToggle.checked = nyActive;
}

export function toggleWinterMusicTheme(forceWinter = null) {
  const cur = (typeof HOOKS.getMusicTheme === 'function' ? HOOKS.getMusicTheme() : 'default') === 'winter';
  const next = forceWinter === null ? !cur : Boolean(forceWinter);
  if (typeof HOOKS.setMusicTheme === 'function') {
    HOOKS.setMusicTheme(next ? 'winter' : 'default', { autoplay: true, enableIfMuted: next });
  }
  syncAdventWinterMusicButton();
  HOOKS.onMusicThemeChanged?.();
  const dict = adventDict();
  HOOKS.flash?.(next ? dict.winterMusicToastOn : dict.winterMusicToastOff);
  return next;
}

export function toggleWardrobeNewYearMusicTheme(forceNewYear = null) {
  const cur = (typeof HOOKS.getMusicTheme === 'function' ? HOOKS.getMusicTheme() : 'default') === 'newyear';
  const next = forceNewYear === null ? !cur : Boolean(forceNewYear);
  if (typeof HOOKS.setMusicTheme === 'function') {
    HOOKS.setMusicTheme(next ? 'newyear' : 'default', { autoplay: true, enableIfMuted: next });
  }
  syncAdventWinterMusicButton();
  HOOKS.onMusicThemeChanged?.();
  const dict = adventDict();
  HOOKS.flash?.(next ? dict.newYearMusicToastOn : dict.newYearMusicToastOff);
  return next;
}

export function renderAdventModal() {
  const modal = el('advent-modal');
  const body = el('advent-body');
  if (!modal || !body) return;
  const dict = getAdventMonthStrings();
  const wardrobeOnly = ADVENT_TAB === 'wardrobe';
  const souvenirView = wardrobeOnly && WARDROBE_VIEW === 'tree_souvenir';
  modal.classList.toggle('wardrobe-mode', wardrobeOnly);
  const kicker = el('advent-modal-kicker');
  const titleEl = el('advent-modal-title');
  const closeBtn = el('advent-close');
  if (kicker) kicker.textContent = wardrobeOnly ? dict.wardrobeKicker : dict.adventKicker;
  if (titleEl) titleEl.textContent = souvenirView ? dict.wardrobeTreeSouvenirTitle
    : wardrobeOnly ? dict.tabWardrobe : dict.modalTitle;
  if (closeBtn) closeBtn.setAttribute('aria-label', wardrobeOnly ? dict.closeWardrobe : dict.closeAdvent);
  const tabsEl = modal.querySelector('.advent-tabs');
  const musicBar = el('advent-winter-music-btn');
  const rewardBanner = el('advent-reward-banner');
  if (tabsEl) tabsEl.hidden = wardrobeOnly;
  if (musicBar) musicBar.hidden = wardrobeOnly;
  if (wardrobeOnly && rewardBanner) { rewardBanner.hidden = true; rewardBanner.innerHTML = ''; }
  syncAdventWinterMusicButton();

  const tabs = [
    ['contract', dict.tabContract],
    ['daily_top', dict.tabDailyTop],
  ];
  modal.querySelectorAll('.advent-tab').forEach(btn => {
    const id = btn.dataset.tab;
    const pair = tabs.find(t => t[0] === id);
    if (pair) btn.textContent = pair[1];
    btn.classList.toggle('is-active', id === ADVENT_TAB);
    btn.setAttribute('aria-selected', id === ADVENT_TAB ? 'true' : 'false');
  });

  body.innerHTML = '';
  if (souvenirView) renderTreeSouvenirView(body, dict);
  else if (ADVENT_TAB === 'daily_top') renderDailyTopTab(body);
  else if (ADVENT_TAB === 'wardrobe') renderWardrobeTab(body);
  else renderContractTab(body);
}

export function openAdventModal(tab = 'contract', dayNum = undefined, monthId = '') {
  const modal = el('advent-modal');
  if (!modal) return false;
  // Normal entry opens the current month. A completed catch-up contract opens
  // its own month instead, even when the next season has already begun.
  const requested = monthId && getAdventMonthById(monthId);
  setAdventActiveMonth(requested && requested.from <= getTodayUtcDateStr() ? requested.id : '');
  ADVENT_TAB = ['contract', 'daily_top', 'wardrobe'].includes(tab) ? tab : 'contract';
  WARDROBE_VIEW = 'main';
  // The calendar needs the current month; the wardrobe needs the schedules of
  // all displayed cosmetics and requests those separately after its first paint.
  const monthNow = getAdventMonth();
  if ((ADVENT_TAB !== 'wardrobe' || !HOOKS.ensureWardrobePacks)
      && monthNow && !isAdventMonthLoaded(monthNow.id, monthNow) && HOOKS.ensureMonthPack) {
    Promise.resolve(HOOKS.ensureMonthPack(monthNow.id))
      .then(refreshAfterMonthPack)
      .catch(() => {});
  }
  if (dayNum != null) {
    ADVENT_SELECTED_DAY = Math.max(1, Math.min(ADVENT_TOTAL_DAYS, Number(dayNum) || 1));
  } else {
    const month = getAdventMonth();
    const { days } = getAdventMonthState(month.id);
    const maxDay = getMaxUnlockableAdventDay(raidNow(), month);
    // On transition week, the first unclaimed window is the only new one
    // playable; otherwise prefer a claimable window or today's contract.
    const transition = getAdventTransition();
    let pick = transition?.monthId === month.id
      ? (Array.from({ length: ADVENT_TOTAL_DAYS }, (_, i) => i + 1).find(d => !days[String(d)]?.claimed) || 1)
      : (getTodayAdventDayNum() || maxDay || 1);
    for (let d = 1; d <= maxDay; d++) {
      const rec = days[String(d)];
      if (rec && rec.completed && !rec.claimed && getAdventDayAccess(d, month).allowed) { pick = d; break; }
    }
    ADVENT_SELECTED_DAY = pick;
  }
  const banner = el('advent-reward-banner');
  if (banner) { banner.hidden = true; banner.innerHTML = ''; }
  ADVENT_OPEN = true;
  syncGarageSnow();
  modal.classList.add('show');
  renderAdventModal();
  if (ADVENT_TAB === 'wardrobe') requestWardrobePacks();
  HOOKS.onModalToggle?.();
  el('advent-close')?.focus?.({ preventScroll: true });
  return true;
}

export function closeAdventModal() {
  const modal = el('advent-modal');
  if (!ADVENT_OPEN && !modal?.classList.contains('show')) return false;
  ADVENT_OPEN = false;
  WARDROBE_VIEW = 'main';
  modal?.classList.remove('show');
  updateAdventGarageBadge();
  syncGarageSnow();
  HOOKS.onClose?.();
  HOOKS.onModalToggle?.();
  return true;
}

export function refreshAdventUiForLanguage() {
  updateAdventGarageBadge();
  if (ADVENT_OPEN) renderAdventModal();
}

let ADVENT_DATE_TIMER = 0;
let ADVENT_LAST_DATE = '';
function refreshAdventForDate() {
  const today = getTodayUtcDateStr();
  const changed = today !== ADVENT_LAST_DATE;
  const monthChanged = today.slice(0, 7) !== ADVENT_LAST_DATE.slice(0, 7);
  ADVENT_LAST_DATE = today;
  applyCosmeticsToDom();
  updateAdventGarageBadge();
  if (ADVENT_OPEN) renderAdventModal();
  // A WebView can remain open across midnight. Refresh the index/current pack
  // then, just as on launch, without polling or prefetching future rewards.
  if (changed && HOOKS.ensureCurrentMonth) {
    Promise.resolve(HOOKS.ensureCurrentMonth({ force: monthChanged })).then(refreshAfterMonthPack).catch(() => {});
  }
}

function scheduleAdventDateRefresh() {
  if (ADVENT_DATE_TIMER) clearTimeout(ADVENT_DATE_TIMER);
  const now = raidNow();
  const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  ADVENT_DATE_TIMER = setTimeout(() => {
    ADVENT_DATE_TIMER = 0;
    refreshAdventForDate();
    scheduleAdventDateRefresh();
  }, Math.max(1000, midnight - now.getTime() + 50));
}

export function initAdventCosmetics() {
  ADVENT_LAST_DATE = getTodayUtcDateStr();
  repairClaimedAdventRewards();
  applyCosmeticsToDom();
  updateAdventGarageBadge();
  scheduleAdventDateRefresh();
  document.addEventListener('raid:profile-switched', () => {
    DAILY_TOP_SELECTION = null;
    repairClaimedAdventRewards();
  });

  el('picker-advent')?.addEventListener('click', () => openAdventModal('contract'));
  el('picker-wardrobe')?.addEventListener('click', () => openAdventModal('wardrobe'));
  el('advent-close')?.addEventListener('click', () => closeAdventModal());
  el('advent-winter-music-btn')?.addEventListener('click', () => toggleWinterMusicTheme());
  syncAdventWinterMusicButton();
  el('advent-modal')?.addEventListener('click', e => {
    if (e.target === el('advent-modal')) closeAdventModal();
  });
  el('advent-modal')?.querySelectorAll('.advent-tab').forEach(btn => {
    btn.addEventListener('click', () => {
      ADVENT_TAB = btn.dataset.tab || 'contract';
      renderAdventModal();
    });
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && ADVENT_OPEN && !e.defaultPrevented && !HOOKS.isOverlayAboveOpen?.()) {
      e.preventDefault();
      closeAdventModal();
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) { refreshAdventForDate(); scheduleAdventDateRefresh(); }
    else syncGarageSnow();
  });
}
