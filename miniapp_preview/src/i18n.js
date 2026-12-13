// =====================================================================
// RAID: Magic of Steel — Internationalization (i18n) Engine
// Extensible multi-language layer. Russian ('ru') is the built-in base
// locale; English ('en') is the first full translation via LOCALE_EN.
// Future languages only need a locale_XX.js registered in LOCALES.
// =====================================================================

import { LOCALE_EN } from './locale_en.js';
import {
  ENEMY_FEATS, ALL_SKILLS, RETUNE_SKILL, STATS, ITEM_STAT, ITEM_STAT_SHORT,
  ITEM_SLOTS, ITEM_NAMES, ITEM_PREFIXES, CLASSES, RACE_INFO, CLASS_TRAITS,
  RAID_REGIONS, RAID_MODE_INFO,
} from './config_data.js';
import {
  S, SCORE_TYPES, ACHIEVEMENTS, ACHIEVEMENT_RACES, MODE_RESUME_META,
} from './state_storage.js';

export const LANG_STORAGE_KEY = 'raid:magitech:lang';
export const SUPPORTED_LANGS = ['ru', 'en'];

const LOCALES = {
  en: LOCALE_EN,
};

export function registerLocale(code, bundle) {
  if (!code || !bundle) return;
  const norm = String(code).toLowerCase();
  LOCALES[norm] = bundle;
  if (!SUPPORTED_LANGS.includes(norm)) SUPPORTED_LANGS.push(norm);
}

let currentLang = 'ru';
let baselineCaptured = false;
let ruCatalogs = null;
let ruDomSnapshot = null;
let ruUpdatesSnapshot = null;
let ruHapticsSnapshot = null;
let ruBuildLabels = null;
let detectedBuildId = '';
let onChangeCallback = null;

// Bidirectional lookup tables for item names & prefixes (built on baseline capture)
let ruToEnItemBase = null;
let enToRuItemBase = null;
let ruToEnPrefix = null;
let enToRuPrefix = null;

export function normalizeLang(raw) {
  if (!raw) return null;
  const norm = String(raw).trim().toLowerCase().slice(0, 2);
  return SUPPORTED_LANGS.includes(norm) ? norm : null;
}

export function getLang() {
  return currentLang;
}

export function isEn() {
  return currentLang === 'en';
}

export function langLocale(lang = currentLang) {
  return LOCALES[lang]?.locale || 'ru-RU';
}

export function formatVars(template, vars) {
  if (!vars || typeof template !== 'string') return template;
  return template.replace(/\{(\w+)\}/g, (match, key) => (
    Object.prototype.hasOwnProperty.call(vars, key) && vars[key] !== undefined && vars[key] !== null
      ? String(vars[key])
      : match
  ));
}

// Primary inline translation helper:
// In Russian ('ru'), returns `ruTemplate` formatted with `vars` (zero duplication).
// In other languages, looks up `LOCALES[currentLang].UI[key]` with `vars`.
export function tx(ruTemplate, key, vars) {
  const bundle = LOCALES[currentLang];
  const tpl = bundle && bundle.UI && Object.prototype.hasOwnProperty.call(bundle.UI, key)
    ? bundle.UI[key]
    : ruTemplate;
  return formatVars(tpl, vars);
}

// Key-only lookup (useful when the caller provides a key present in LOCALE_EN.UI)
export function t(key, vars, fallback = '') {
  const bundle = LOCALES[currentLang];
  const tpl = bundle && bundle.UI && Object.prototype.hasOwnProperty.call(bundle.UI, key)
    ? bundle.UI[key]
    : fallback;
  return formatVars(tpl, vars);
}

// Lookup for structured non-string locale data (arrays/objects in bundle.UI or bundle root)
export function tData(ruValue, key) {
  const bundle = LOCALES[currentLang];
  if (!bundle) return ruValue;
  if (bundle.UI && Object.prototype.hasOwnProperty.call(bundle.UI, key)) return bundle.UI[key];
  if (Object.prototype.hasOwnProperty.call(bundle, key)) return bundle[key];
  return ruValue;
}

// ---------------------------------------------------------------------
// Baseline snapshotting (captures original Russian DOM & JS catalogs)
// ---------------------------------------------------------------------
function detectBuildId() {
  if (detectedBuildId) return detectedBuildId;
  try {
    const meta = document.querySelector('meta[name="raid-build"]');
    if (meta && meta.content) {
      detectedBuildId = meta.content.trim();
      return detectedBuildId;
    }
    const lbl = document.querySelector('.build-label');
    if (lbl && lbl.textContent) {
      const m = lbl.textContent.match(/(?:Сборка|Build)\s+(.+)$/i);
      if (m) {
        detectedBuildId = m[1].trim();
        return detectedBuildId;
      }
    }
  } catch (_) {}
  return '';
}

function buildItemTranslationMaps() {
  if (!ruCatalogs) return;
  ruToEnItemBase = new Map();
  enToRuItemBase = new Map();
  ruToEnPrefix = new Map();
  enToRuPrefix = new Map();

  for (const [slot, ruList] of Object.entries(ruCatalogs.ITEM_NAMES)) {
    const enList = LOCALE_EN.ITEM_NAMES?.[slot];
    if (!enList) continue;
    for (let i = 0; i < ruList.length && i < enList.length; i++) {
      ruToEnItemBase.set(ruList[i], enList[i]);
      enToRuItemBase.set(enList[i], ruList[i]);
    }
  }
  // Legacy pre-#373 weapon[0] base name in in-progress saves:
  if (!ruToEnItemBase.has('Ржавый клинок')) ruToEnItemBase.set('Ржавый клинок', 'Steel Blade');
  if (!enToRuItemBase.has('Rusted Blade')) enToRuItemBase.set('Rusted Blade', 'Стальной клинок');
  const ruPrefs = ruCatalogs.ITEM_PREFIXES || [];
  const enPrefs = LOCALE_EN.ITEM_PREFIXES || [];
  for (let i = 0; i < ruPrefs.length && i < enPrefs.length; i++) {
    ruToEnPrefix.set(ruPrefs[i], enPrefs[i]);
    enToRuPrefix.set(enPrefs[i], ruPrefs[i]);
  }
}

function getAttr(node, name) {
  return typeof node?.getAttribute === 'function' ? node.getAttribute(name) : null;
}
function setAttr(node, name, value) {
  if (!node) return;
  if (value == null) {
    if (typeof node.removeAttribute === 'function') node.removeAttribute(name);
  } else if (typeof node.setAttribute === 'function') {
    node.setAttribute(name, value);
  }
}

export function captureRuBaseline() {
  if (baselineCaptured) return;
  baselineCaptured = true;
  detectBuildId();

  ruCatalogs = {
    ENEMY_FEATS: Object.fromEntries(
      Object.entries(ENEMY_FEATS).map(([k, v]) => [k, { name: v.name, feats: [...v.feats] }]),
    ),
    ALL_SKILLS: ALL_SKILLS.map((s) => ({
      id: s.id,
      name: s.name,
      desc: s.desc,
    })),
    RETUNE_SKILL: {
      name: RETUNE_SKILL.name,
      desc: RETUNE_SKILL.desc,
    },
    STATS: STATS.map((s) => ({
      id: s.id,
      name: s.name,
      chip: s.chip,
      desc: s.id === 'vitality' ? null : s.desc,
    })),
    ITEM_STAT: Object.fromEntries(
      Object.entries(ITEM_STAT).map(([k, v]) => [
        k,
        { name: v.name, desc: k === 'vitality' ? null : v.desc },
      ]),
    ),
    ITEM_STAT_SHORT: { ...ITEM_STAT_SHORT },
    ITEM_SLOTS: ITEM_SLOTS.map((s) => ({ id: s.id, name: s.name })),
    ITEM_NAMES: Object.fromEntries(
      Object.entries(ITEM_NAMES).map(([k, arr]) => [k, [...arr]]),
    ),
    ITEM_PREFIXES: [...ITEM_PREFIXES],
    CLASSES: CLASSES.map((c) => ({
      id: c.id,
      name: c.name,
      perkName: c.perkName,
      flawName: c.flawName,
      raceName: c.raceName,
      perkDesc: c.perkDesc,
      flawDesc: c.flawDesc,
      clsDesc: c.clsDesc,
      uniqueSkillDesc: c.uniqueSkillDesc,
      raceDesc: c.raceDesc,
    })),
    RACE_INFO: Object.fromEntries(
      Object.entries(RACE_INFO).map(([k, v]) => [k, { name: v.name, desc: v.desc }]),
    ),
    CLASS_TRAITS: {
      perks: Object.fromEntries(
        Object.entries(CLASS_TRAITS.perks).map(([k, v]) => [k, { name: v.name, desc: v.desc }]),
      ),
      flaws: Object.fromEntries(
        Object.entries(CLASS_TRAITS.flaws).map(([k, v]) => [k, { name: v.name, desc: v.desc }]),
      ),
    },
    RAID_REGIONS: Object.fromEntries(
      Object.entries(RAID_REGIONS).map(([k, v]) => [
        k,
        { title: v.title, short: v.short, element: v.element },
      ]),
    ),
    RAID_MODE_INFO: Object.fromEntries(
      Object.entries(RAID_MODE_INFO).map(([k, v]) => [k, { short: v.short, desc: v.desc }]),
    ),
    MODE_RESUME_META: Object.fromEntries(
      Object.entries(MODE_RESUME_META).map(([k, v]) => [k, { name: v.name, short: v.short }]),
    ),
    SCORE_TYPES: [...SCORE_TYPES],
    ACHIEVEMENTS: ACHIEVEMENTS.map((a) => (a ? { title: a.title, description: a.description } : null)),
  };

  buildItemTranslationMaps();

  if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return;

  ruDomSnapshot = new Map();
  for (const selector of Object.keys(LOCALE_EN.HTML || {})) {
    const node = document.querySelector(selector);
    if (!node) continue;
    const spec = LOCALE_EN.HTML[selector];
    const snap = {};
    if (Object.prototype.hasOwnProperty.call(spec, 'html')) snap.html = node.innerHTML;
    if (Object.prototype.hasOwnProperty.call(spec, 'text')) snap.text = node.textContent;
    if (Object.prototype.hasOwnProperty.call(spec, 'aria')) snap.aria = getAttr(node, 'aria-label');
    if (Object.prototype.hasOwnProperty.call(spec, 'title')) snap.title = getAttr(node, 'title');
    if (Object.prototype.hasOwnProperty.call(spec, 'placeholder')) snap.placeholder = getAttr(node, 'placeholder');
    ruDomSnapshot.set(selector, snap);
  }

  ruUpdatesSnapshot = new Map();
  if (typeof document.querySelectorAll === 'function') {
    for (const li of document.querySelectorAll('#updates-modal li[data-release]')) {
      const rel = getAttr(li, 'data-release');
      if (rel) ruUpdatesSnapshot.set(rel, li.innerHTML);
    }
  }

  ruHapticsSnapshot = [];
  if (typeof document.querySelectorAll === 'function') {
    for (const seg of document.querySelectorAll('.haptics-segments:not(.perf-fps-segments)')) {
      const segSnap = {
        node: seg,
        aria: getAttr(seg, 'aria-label'),
        items: [],
      };
      if (typeof seg.querySelectorAll === 'function') {
        for (const label of seg.querySelectorAll('label')) {
          const input = typeof label.querySelector === 'function' ? label.querySelector('input[type="radio"]') : null;
          const span = typeof label.querySelector === 'function' ? label.querySelector('span') : null;
          if (!input) continue;
          segSnap.items.push({
            value: input.value,
            label,
            input,
            span,
            title: getAttr(label, 'title'),
            aria: getAttr(input, 'aria-label'),
            text: span ? span.textContent : '',
          });
        }
      }
      ruHapticsSnapshot.push(segSnap);
    }
  }

  ruBuildLabels = [];
  if (typeof document.querySelectorAll === 'function') {
    for (const node of document.querySelectorAll('.build-label')) {
      ruBuildLabels.push({ node, text: node.textContent });
    }
  }
}

// ---------------------------------------------------------------------
// Catalog swapping (mutates shared config_data.js / state_storage.js objects)
// ---------------------------------------------------------------------
function setStatVitalityDescGetter(target, lang) {
  const bundle = LOCALES[lang];
  Object.defineProperty(target, 'desc', {
    configurable: true,
    enumerable: true,
    get() {
      if (bundle?.STATS?.vitality) {
        return S && S.mode === 'pretzel'
          ? bundle.STATS.vitality.pretzelDesc
          : bundle.STATS.vitality.desc;
      }
      return S && S.mode === 'pretzel'
        ? '+5% к шансу бонусных зелий (в «Кренделе» HP держится на 100)'
        : '+5 к макс. HP и +5% к шансу бонусных зелий — крепче нервы, толще шкура';
    },
  });
}

function setItemVitalityDescGetter(target, lang) {
  const bundle = LOCALES[lang];
  Object.defineProperty(target, 'desc', {
    configurable: true,
    enumerable: true,
    get() {
      if (bundle?.ITEM_STAT?.vitality) {
        return S && S.mode === 'pretzel'
          ? bundle.ITEM_STAT.vitality.pretzelDesc
          : bundle.ITEM_STAT.vitality.desc;
      }
      return S && S.mode === 'pretzel'
        ? '+5% к шансу бонусного зелья (в «Кренделе» максимум HP держится на 100)'
        : '+5 к максимуму здоровья и +5% к шансу бонусного зелья';
    },
  });
}

export function applyLocaleCatalogs(lang = currentLang) {
  captureRuBaseline();
  const bundle = LOCALES[lang];

  // 1. Special enemies
  for (const [id, feat] of Object.entries(ENEMY_FEATS)) {
    const src = bundle?.ENEMY_FEATS?.[Number(id)] || bundle?.ENEMY_FEATS?.[id] || ruCatalogs.ENEMY_FEATS[id];
    if (src) {
      feat.name = src.name;
      if (Array.isArray(src.feats)) feat.feats = [...src.feats];
    }
  }

  // 2. Active skills + Retune
  for (let i = 0; i < ALL_SKILLS.length; i++) {
    const sk = ALL_SKILLS[i];
    const ru = ruCatalogs.ALL_SKILLS[i];
    const src = bundle?.SKILLS?.[sk.id] || ru;
    if (src) {
      sk.name = src.name;
      sk.desc = src.desc;
    }
  }
  {
    const src = bundle?.SKILLS?.retune || ruCatalogs.RETUNE_SKILL;
    RETUNE_SKILL.name = src.name;
    RETUNE_SKILL.desc = src.desc;
  }

  // 3. Level-up stats
  for (let i = 0; i < STATS.length; i++) {
    const st = STATS[i];
    const ru = ruCatalogs.STATS[i];
    const src = bundle?.STATS?.[st.id] || ru;
    if (src) {
      st.name = src.name;
      if (src.chip) st.chip = src.chip;
    }
    if (st.id === 'vitality') {
      setStatVitalityDescGetter(st, lang);
    } else if (src && src.desc !== undefined && src.desc !== null) {
      st.desc = src.desc;
    }
  }

  // 4. Item stats & short labels
  for (const [k, st] of Object.entries(ITEM_STAT)) {
    const ru = ruCatalogs.ITEM_STAT[k];
    const src = bundle?.ITEM_STAT?.[k] || ru;
    if (src) st.name = src.name;
    if (k === 'vitality') {
      setItemVitalityDescGetter(st, lang);
    } else if (src && src.desc !== undefined && src.desc !== null) {
      st.desc = src.desc;
    }
  }
  for (const k of Object.keys(ruCatalogs.ITEM_STAT_SHORT)) {
    ITEM_STAT_SHORT[k] = bundle?.ITEM_STAT_SHORT?.[k] ?? ruCatalogs.ITEM_STAT_SHORT[k];
  }

  // 5. Item slots, base names, and prefixes
  for (let i = 0; i < ITEM_SLOTS.length; i++) {
    const slot = ITEM_SLOTS[i];
    const ru = ruCatalogs.ITEM_SLOTS[i];
    slot.name = bundle?.ITEM_SLOTS?.[slot.id] || ru.name;
  }
  for (const [slot, ruList] of Object.entries(ruCatalogs.ITEM_NAMES)) {
    const nextList = bundle?.ITEM_NAMES?.[slot] || ruList;
    ITEM_NAMES[slot].splice(0, ITEM_NAMES[slot].length, ...nextList);
  }
  {
    const nextPrefs = bundle?.ITEM_PREFIXES || ruCatalogs.ITEM_PREFIXES;
    ITEM_PREFIXES.splice(0, ITEM_PREFIXES.length, ...nextPrefs);
  }

  // 6. Mechs (CLASSES)
  for (let i = 0; i < CLASSES.length; i++) {
    const cls = CLASSES[i];
    const ru = ruCatalogs.CLASSES[i];
    const src = bundle?.CLASSES?.[cls.id] || ru;
    if (src) {
      cls.name = src.name;
      if (src.perkName !== undefined) cls.perkName = src.perkName;
      if (src.flawName !== undefined) cls.flawName = src.flawName;
      if (src.raceName !== undefined) cls.raceName = src.raceName;
      if (src.perkDesc !== undefined) cls.perkDesc = src.perkDesc;
      if (src.flawDesc !== undefined) cls.flawDesc = src.flawDesc;
      if (src.clsDesc !== undefined) cls.clsDesc = src.clsDesc;
      if (src.uniqueSkillDesc !== undefined) cls.uniqueSkillDesc = src.uniqueSkillDesc;
      if (src.raceDesc !== undefined) cls.raceDesc = src.raceDesc;
    }
  }

  // 7. Pilots (RACE_INFO)
  for (const [raceKey, info] of Object.entries(RACE_INFO)) {
    const ru = ruCatalogs.RACE_INFO[raceKey];
    const src = bundle?.RACE_INFO?.[raceKey] || ru;
    if (src) {
      info.name = src.name;
      info.desc = src.desc;
    }
  }

  // 8. Class traits (Unexpected / Confused + derived from CLASSES)
  for (const [perkId, tr] of Object.entries(CLASS_TRAITS.perks)) {
    const clsMatch = CLASSES.find((c) => c.perk === perkId);
    const ru = ruCatalogs.CLASS_TRAITS.perks[perkId];
    const direct = bundle?.CLASS_TRAITS?.perks?.[perkId];
    if (direct) {
      tr.name = direct.name;
      tr.desc = direct.desc;
    } else if (bundle && clsMatch) {
      tr.name = clsMatch.perkName;
      tr.desc = clsMatch.perkDesc;
    } else if (ru) {
      tr.name = ru.name;
      tr.desc = ru.desc;
    }
  }
  for (const [flawId, tr] of Object.entries(CLASS_TRAITS.flaws)) {
    const clsMatch = CLASSES.find((c) => c.flaw === flawId);
    const ru = ruCatalogs.CLASS_TRAITS.flaws[flawId];
    const direct = bundle?.CLASS_TRAITS?.flaws?.[flawId];
    if (direct) {
      tr.name = direct.name;
      tr.desc = direct.desc;
    } else if (bundle && clsMatch) {
      tr.name = clsMatch.flawName;
      tr.desc = clsMatch.flawDesc;
    } else if (ru) {
      tr.name = ru.name;
      tr.desc = ru.desc;
    }
  }

  // 9. Regions
  for (const [key, reg] of Object.entries(RAID_REGIONS)) {
    const ru = ruCatalogs.RAID_REGIONS[key];
    const src = bundle?.RAID_REGIONS?.[key] || ru;
    if (src) {
      reg.title = src.title;
      reg.short = src.short;
      reg.element = src.element;
    }
  }

  // 10. Modes & score types
  for (const [key, info] of Object.entries(RAID_MODE_INFO)) {
    const ru = ruCatalogs.RAID_MODE_INFO[key];
    const src = bundle?.RAID_MODE_INFO?.[key] || ru;
    if (src) {
      info.short = src.short;
      info.desc = src.desc;
    }
  }
  for (const [key, meta] of Object.entries(MODE_RESUME_META)) {
    const ru = ruCatalogs.MODE_RESUME_META[key];
    const src = bundle?.RUN_MODE_META?.[key] || ru;
    if (src) {
      meta.name = src.name;
      meta.short = src.short;
    }
  }
  {
    const nextScores = bundle?.SCORE_TYPES || ruCatalogs.SCORE_TYPES;
    SCORE_TYPES.splice(0, SCORE_TYPES.length, ...nextScores);
  }

  // 11. Achievements (1..27 dynamic from CLASSES/RACE_INFO, 28..77 from locale table)
  if (ACHIEVEMENTS.length > 1) {
    if (bundle) {
      for (let id = 1; id <= 9; id++) {
        const cls = CLASSES.find((entry) => entry.native === id);
        const raceName = RACE_INFO[ACHIEVEMENT_RACES[id - 1]]?.name || '';
        if (ACHIEVEMENTS[id] && cls) {
          ACHIEVEMENTS[id].title = formatVars(bundle.UI.achMechTitle, { name: cls.name });
          ACHIEVEMENTS[id].description = formatVars(bundle.UI.achMechDesc, { name: cls.name });
        }
        if (ACHIEVEMENTS[id + 9]) {
          ACHIEVEMENTS[id + 9].title = raceName;
          ACHIEVEMENTS[id + 9].description = bundle.UI.achPilotDesc;
        }
        if (ACHIEVEMENTS[id + 18] && cls) {
          ACHIEVEMENTS[id + 18].title = formatVars(bundle.UI.achMasterTitle, { name: cls.name });
          ACHIEVEMENTS[id + 18].description = formatVars(bundle.UI.achMasterDesc, { name: cls.name });
        }
      }
      for (let id = 28; id <= 77; id++) {
        const pair = bundle.ACHIEVEMENTS?.[id];
        if (pair && ACHIEVEMENTS[id]) {
          ACHIEVEMENTS[id].title = pair[0];
          ACHIEVEMENTS[id].description = pair[1];
        }
      }
    } else {
      for (let id = 1; id < ruCatalogs.ACHIEVEMENTS.length; id++) {
        const ru = ruCatalogs.ACHIEVEMENTS[id];
        if (ru && ACHIEVEMENTS[id]) {
          ACHIEVEMENTS[id].title = ru.title;
          ACHIEVEMENTS[id].description = ru.description;
        }
      }
    }
  }
}

// ---------------------------------------------------------------------
// Item & Slot dynamic localization (handles mid-run language switches!)
// ---------------------------------------------------------------------
export function localizedSlotName(slotId, fallback = '') {
  const found = ITEM_SLOTS.find((s) => s.id === slotId);
  return found ? found.name : (fallback || slotId || '');
}

export function formatItemName(base, epithet, lang = currentLang) {
  if (!epithet) return base || '';
  return lang === 'en' ? `${base} "${epithet}"` : `${base} «${epithet}»`;
}

export function localizedItemName(itemOrName) {
  const isObj = itemOrName && typeof itemOrName === 'object';
  const raw = typeof itemOrName === 'string' ? itemOrName : (isObj ? itemOrName.name : '');
  if (!raw) return '';
  captureRuBaseline();
  if (/^Стартовое:\s*/i.test(raw) || /^Starter\s+/i.test(raw)) {
    const slotId = isObj ? itemOrName.slot : null;
    if (slotId) {
      const slotName = localizedSlotName(slotId);
      return currentLang === 'en' ? `Starter ${slotName}` : `Стартовое: ${slotName.toLowerCase()}`;
    }
    const tail = raw.replace(/^(?:Стартовое:\s*|Starter\s+)/i, '').trim().toLowerCase();
    const matched = ruCatalogs.ITEM_SLOTS.find((s) => (
      s.name.toLowerCase() === tail || (LOCALE_EN.ITEM_SLOTS?.[s.id] || '').toLowerCase() === tail
    ));
    if (matched) {
      const slotName = localizedSlotName(matched.id);
      return currentLang === 'en' ? `Starter ${slotName}` : `Стартовое: ${slotName.toLowerCase()}`;
    }
  }
  const baseMap = currentLang === 'en' ? ruToEnItemBase : enToRuItemBase;
  const prefMap = currentLang === 'en' ? ruToEnPrefix : enToRuPrefix;
  if (!baseMap || !prefMap) return raw;

  // Primary item format: "<Base Name> «<Epithet>»" (RU) or "<Base Name> \"<Epithet>\"" (EN)
  const quoted = raw.match(/^(.+?)\s*[«"“]([^»"”]+)[»"”]$/);
  if (quoted) {
    const rawBase = quoted[1].trim();
    const rawEp = quoted[2].trim();
    const nextBase = baseMap.get(rawBase) || rawBase;
    const nextEp = prefMap.get(rawEp) || rawEp;
    if (baseMap.has(rawBase) || prefMap.has(rawEp) || enToRuItemBase?.has(rawBase) || ruToEnItemBase?.has(rawBase)) {
      return formatItemName(nextBase, nextEp, currentLang);
    }
  }

  // Fallback for item objects with catalog indices (e.g. future locales or custom saves)
  if (isObj && itemOrName.slot && Number.isInteger(itemOrName.suffixIndex)
      && Number.isFinite(itemOrName.displayPrefix) && itemOrName.displayPrefix >= 0) {
    const names = ITEM_NAMES[itemOrName.slot];
    if (names && names.length && ITEM_PREFIXES.length) {
      const base = names[itemOrName.suffixIndex % names.length];
      const ep = ITEM_PREFIXES[Math.min(ITEM_PREFIXES.length - 1, Math.floor(itemOrName.displayPrefix / 18))];
      if (base && ep) return formatItemName(base, ep, currentLang);
    }
  }

  if (baseMap.has(raw)) return baseMap.get(raw);
  const spaceIdx = raw.indexOf(' ');
  if (spaceIdx > 0) {
    const first = raw.slice(0, spaceIdx);
    const rest = raw.slice(spaceIdx + 1);
    const nextFirst = prefMap.get(first);
    const nextRest = baseMap.get(rest);
    if (nextFirst && nextRest) return `${nextFirst} ${nextRest}`;
    if (nextFirst) return `${nextFirst} ${rest}`;
    if (nextRest) return `${first} ${nextRest}`;
  }
  return raw;
}

// ---------------------------------------------------------------------
// Static DOM translation & language switcher controls sync
// ---------------------------------------------------------------------
function substituteBuild(str) {
  if (!str || !str.includes('{build}')) return str;
  const bid = detectBuildId();
  return bid ? str.replace(/\{build\}/g, bid) : str;
}

export function localizedUpdateHtml(release, fallbackHtml = '') {
  captureRuBaseline();
  const rel = String(release);
  const bundle = LOCALES[currentLang];
  return bundle?.UPDATES?.[rel] || ruUpdatesSnapshot?.get(rel) || fallbackHtml;
}

export function applyDomTranslations(lang = currentLang) {
  if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return;
  captureRuBaseline();
  const bundle = LOCALES[lang];

  if (document.documentElement) {
    document.documentElement.lang = lang;
    if (document.documentElement.dataset) document.documentElement.dataset.raidLang = lang;
  }
  document.title = bundle?.title || 'RAID · Магия стали';

  // 1. Static HTML map
  if (ruDomSnapshot) {
    for (const [selector, ruSnap] of ruDomSnapshot.entries()) {
      const node = document.querySelector(selector);
      if (!node) continue;
      const spec = bundle?.HTML?.[selector] || ruSnap;
      if (Object.prototype.hasOwnProperty.call(spec, 'html')) {
        node.innerHTML = substituteBuild(spec.html);
      } else if (Object.prototype.hasOwnProperty.call(spec, 'text')) {
        node.textContent = substituteBuild(spec.text);
      }
      if (Object.prototype.hasOwnProperty.call(spec, 'aria')) {
        setAttr(node, 'aria-label', spec.aria);
      }
      if (Object.prototype.hasOwnProperty.call(spec, 'title')) {
        setAttr(node, 'title', spec.title);
      }
      if (Object.prototype.hasOwnProperty.call(spec, 'placeholder')) {
        setAttr(node, 'placeholder', spec.placeholder);
      }
    }
  }

  // 2. Updates release notes (#updates-modal li[data-release])
  if (ruUpdatesSnapshot) {
    for (const [rel, ruHtml] of ruUpdatesSnapshot.entries()) {
      const li = document.querySelector(`#updates-modal li[data-release="${rel}"]`);
      if (!li) continue;
      const nextHtml = bundle?.UPDATES?.[rel] || ruHtml;
      li.innerHTML = nextHtml;
    }
  }

  // 3. Haptics segmented radio labels (shared across 3 panels)
  if (ruHapticsSnapshot) {
    for (const seg of ruHapticsSnapshot) {
      const groupAria = bundle?.UI?.hapticsGroupAria || seg.aria;
      if (groupAria) setAttr(seg.node, 'aria-label', groupAria);
      for (const item of seg.items) {
        const spec = bundle?.HAPTICS?.[item.value];
        if (spec) {
          if (item.span) item.span.textContent = spec.label;
          setAttr(item.input, 'aria-label', spec.aria);
          setAttr(item.label, 'title', spec.title);
        } else {
          if (item.span) item.span.textContent = item.text;
          if (item.aria) setAttr(item.input, 'aria-label', item.aria);
          if (item.title) setAttr(item.label, 'title', item.title);
        }
      }
    }
  }

  // 4. Build labels
  const bid = detectBuildId();
  if (ruBuildLabels) {
    for (const item of ruBuildLabels) {
      if (bundle && bid) item.node.textContent = `Build ${bid}`;
      else item.node.textContent = item.text;
    }
  }

  // 5. Language switcher controls (floating medallion + segmented buttons)
  syncLangControls();
}

export function syncLangControls() {
  if (typeof document === 'undefined') return;
  const code = currentLang.toUpperCase();
  const nextLang = SUPPORTED_LANGS[(SUPPORTED_LANGS.indexOf(currentLang) + 1) % SUPPORTED_LANGS.length];
  const toggleBtn = typeof document.getElementById === 'function' ? document.getElementById('raid-lang-toggle') : null;
  if (toggleBtn) {
    const codeEl = typeof toggleBtn.querySelector === 'function' ? toggleBtn.querySelector('.raid-lang-code') : null;
    if (codeEl) codeEl.textContent = code;
    else toggleBtn.textContent = code;
    if (toggleBtn.dataset) toggleBtn.dataset.lang = currentLang;
    const label = currentLang === 'en'
      ? `Language: English. Switch to ${nextLang.toUpperCase()}`
      : `Язык: Русский. Переключить на ${nextLang.toUpperCase()}`;
    setAttr(toggleBtn, 'aria-label', label);
    setAttr(toggleBtn, 'title', currentLang === 'en' ? 'Language: EN (tap to switch)' : 'Язык: RU (нажми для смены)');
  }
  if (typeof document.querySelectorAll === 'function') {
    for (const btn of document.querySelectorAll('[data-raid-lang]')) {
      const isActive = btn.dataset?.raidLang === currentLang;
      setAttr(btn, 'aria-pressed', String(isActive));
      btn.classList?.toggle('is-active', isActive);
    }
  }
}

// ---------------------------------------------------------------------
// Storage, initialization & switching
// ---------------------------------------------------------------------
export function readStoredLang() {
  try {
    if (typeof location !== 'undefined' && location.search) {
      const qp = new URLSearchParams(location.search).get('lang');
      const normQp = normalizeLang(qp);
      if (normQp) return normQp;
    }
  } catch (_) {}
  try {
    if (typeof localStorage !== 'undefined') {
      const saved = normalizeLang(localStorage.getItem(LANG_STORAGE_KEY));
      if (saved) return saved;
    }
  } catch (_) {}
  return 'ru';
}

// Translating a long, open update history changes the heights of the entries
// above the reader. Keep the focused (or first visible) entry in place rather
// than restoring an obsolete pixel scroll offset from the other language.
function captureUpdateScrollAnchor() {
  if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return null;
  const dialog = document.getElementById('updates-modal'), body = document.getElementById('updates-body');
  if (!dialog?.classList?.contains('show') || !body?.getBoundingClientRect || !body.querySelectorAll) return null;
  const view = body.getBoundingClientRect(), focused = document.activeElement;
  const candidates = focused && focused !== body && body.contains(focused) ? [focused] : [];
  candidates.push(...body.querySelectorAll('#updates-description, #updates-history > summary, #updates-history-note, #updates-boundary, .updates-group-copy, .updates-group-details > summary, li[data-release]'));
  const anchor = candidates.find(node => {
    const rect = node.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && rect.bottom > view.top && rect.top < view.bottom;
  });
  return { body, anchor, offset: anchor ? anchor.getBoundingClientRect().top - view.top : 0, scrollTop: body.scrollTop };
}
function restoreUpdateScrollAnchor(snapshot) {
  if (!snapshot) return;
  const { body, anchor, offset, scrollTop } = snapshot;
  if (anchor?.isConnected && body.contains(anchor)) {
    const newOffset = anchor.getBoundingClientRect().top - body.getBoundingClientRect().top;
    body.scrollTop += newOffset - offset;
  } else body.scrollTop = scrollTop;
}

export function setLanguage(lang, { persist = true, notify = true } = {}) {
  const next = normalizeLang(lang) || 'ru';
  const updateScroll = captureUpdateScrollAnchor();
  captureRuBaseline();
  currentLang = next;
  if (persist) {
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(LANG_STORAGE_KEY, next);
    } catch (_) {}
  }
  applyLocaleCatalogs(next);
  applyDomTranslations(next);
  if (notify && typeof onChangeCallback === 'function') {
    onChangeCallback(next);
  }
  restoreUpdateScrollAnchor(updateScroll);
  return next;
}

export function cycleLanguage() {
  const idx = SUPPORTED_LANGS.indexOf(currentLang);
  const next = SUPPORTED_LANGS[(idx + 1) % SUPPORTED_LANGS.length];
  return setLanguage(next, { persist: true, notify: true });
}

let controlsBound = false;
export function initI18n(onChange) {
  onChangeCallback = typeof onChange === 'function' ? onChange : null;
  captureRuBaseline();

  if (typeof document !== 'undefined' && !controlsBound) {
    controlsBound = true;
    const toggleBtn = typeof document.getElementById === 'function' ? document.getElementById('raid-lang-toggle') : null;
    if (toggleBtn && typeof toggleBtn.addEventListener === 'function') {
      toggleBtn.addEventListener('click', () => {
        cycleLanguage();
      });
    }
    if (typeof document.querySelectorAll === 'function') {
      for (const btn of document.querySelectorAll('[data-raid-lang]')) {
        if (typeof btn.addEventListener !== 'function') continue;
        btn.addEventListener('click', () => {
          const target = normalizeLang(btn.dataset?.raidLang);
          if (target && target !== currentLang) setLanguage(target, { persist: true, notify: true });
        });
      }
    }
  }

  const initial = readStoredLang();
  currentLang = initial;
  if (initial !== 'ru') {
    applyLocaleCatalogs(initial);
    applyDomTranslations(initial);
  } else {
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.lang = 'ru';
      if (document.documentElement.dataset) document.documentElement.dataset.raidLang = 'ru';
    }
    syncLangControls();
  }
  return initial;
}
