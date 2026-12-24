// miniapp_preview/src/tree_retire.js
import { raidNowMs } from './dev_clock.js';
// «Можно и убрать ёлочку» — добровольное выключение новогодней ёлки (с 2027-01-15 UTC).
//
// Игрок, у которого ёлка активна, с 15 января 2027 видит кнопку: ёлка, задания,
// огни и дропы уходят в «архив» до следующего декабря. Остаётся один сувенир на
// выбор: один след пальца (из заработанных ёлкой) либо значок Топа «🎄 Ель»
// (`badge_pine`). Выбор окончательный; несовпавшие следы блокируются в гардеробе
// («архив · только просмотр») и снова открываются 2027-12-01 (TREE_ARCHIVE_RETURN_AT).
// Печеньки судьбы не затрагиваются.
//
// Запись живёт внутри сезонного blob'а (`raid:seasonal`) как `treeRetire` и едет
// по существующей облачной синхронизации. Модуль намеренно чистый: никаких
// импортов — функции принимают данные (и хранилище) параметрами, поэтому его
// можно тестировать в node без браузера.

// Annual cycles: the New Year season runs Nov 24 (pack preload) .. Feb 1 of
// the next year, named by its December-start year. The current season is
// resolved from the date, so the tree launches every December in ANY year
// (2256 included) with no code change. Season Y dates:
//   download Nov 24 Y · start Dec 1 Y · retire Jan 15 Y+1 · end Feb 1 Y+1 ·
//   archive back Dec 1 Y+1.
export function treeSeasonYearAt(nowMs) {
  const year = new Date(nowMs).getUTCFullYear();
  return nowMs >= Date.UTC(year, 10, 24) ? year : year - 1;
}
export function treeSeasonDates(seasonYear) {
  return {
    downloadAt: Date.UTC(seasonYear, 10, 24),
    startAt: Date.UTC(seasonYear, 11, 1),
    retireAt: Date.UTC(seasonYear + 1, 0, 15),
    endAt: Date.UTC(seasonYear + 1, 1, 1),
    archiveReturnAt: Date.UTC(seasonYear + 1, 11, 1),
  };
}
export function activeTreeSeasonId(nowMs = raidNowMs()) {
  return `${treeSeasonYearAt(nowMs)}_new_year`;
}

export const TREE_RETIRE_AVAILABLE_AT = Date.UTC(2027, 0, 15); // 2027-01-15T00:00:00Z (legacy 2026-season value)
// Новогоднее празднование кончается 1 февраля 2027 (решение владельца
// 2026-12-11): с этого дня ёлка, её огни и колокольчики в «Облике» убираются
// сами, даже если кнопку «Убрать ёлочку» никто не нажимал. Сувенир при этом
// не теряется — он выбирается позже в «Облике», без срока.
// Новогодний сезон открывается 1 декабря 2026: до этого дня ёлка спит —
// нет баннера, гирлянды в гараже, окна и дропа игрушек, даже если в сейве
// уже active (например, при переводе игровых часов назад в дебаге).
export const TREE_EVENT_START_AT = Date.UTC(2026, 11, 1);      // 2026-12-01T00:00:00Z (legacy 2026-season value)
export const TREE_EVENT_END_AT = Date.UTC(2027, 1, 1);         // 2027-02-01T00:00:00Z (legacy 2026-season value)
export const TREE_ARCHIVE_RETURN_AT = Date.UTC(2027, 11, 1);   // следующая ёлка (legacy 2026-season value)
export const TREE_SEASONAL_KEY = 'raid:seasonal';

// Шесть «ёлочных» следов пальца — только они уходят в архив.
export const TREE_TRAIL_IDS = Object.freeze([
  'trail_frost_mist',
  'trail_stardust',
  'trail_ember_comet',
  'trail_neon_blade',
  'trail_sparkler',
  'trail_firework',
]);
export const TREE_TOP_BADGE_ID = 'badge_pine'; // «Значок Топа 🎄 Ель»

const TRAIL_SET = new Set(TREE_TRAIL_IDS);
const MIN_VALID_TS = Date.UTC(2026, 0, 1);
const MAX_VALID_TS = Date.UTC(9999, 11, 31); // annual cycles: any year the season resolves to stays valid

export function isTreeRetireOpen(nowMs = raidNowMs()) {
  return Number.isFinite(nowMs) && nowMs >= treeSeasonDates(treeSeasonYearAt(nowMs)).retireAt;
}

// Ивент закончился: ёлочные следы и колокольчики больше не показываются.
export function isTreeEventOver(nowMs = raidNowMs()) {
  return Number.isFinite(nowMs) && nowMs >= treeSeasonDates(treeSeasonYearAt(nowMs)).endAt;
}

// Сезон ещё не начался: ёлочные меха не показываются и не падают.
export function isTreeEventNotStarted(nowMs = raidNowMs()) {
  return Number.isFinite(nowMs) && nowMs < treeSeasonDates(treeSeasonYearAt(nowMs)).startAt;
}

// Архив «до следующего года» снимается автоматически с приходом следующего
// декабря сезона: для записи, убранной в сезоне S, — 1 декабря года S+1.
// Без retiredAt: ближайший прошедший Dec 1 текущего UTC-года.
export function isTreeArchiveExpired(nowMs = raidNowMs(), retiredAt) {
  if (!Number.isFinite(nowMs)) return false;
  if (Number.isFinite(retiredAt)) {
    return nowMs >= Date.UTC(treeSeasonYearAt(retiredAt) + 1, 11, 1);
  }
  return nowMs >= Date.UTC(new Date(nowMs).getUTCFullYear(), 11, 1);
}

export function isTreeRetireRecord(raw) {
  return sanitizeTreeRetire(raw) !== null;
}

export function sanitizeTreeRetire(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const retiredAt = Number(raw.retiredAt);
  if (!Number.isSafeInteger(retiredAt) || retiredAt < MIN_VALID_TS || retiredAt > MAX_VALID_TS) return null;
  let souvenirKind = raw.souvenirKind === 'trail' || raw.souvenirKind === 'badge' ? raw.souvenirKind : '';
  let souvenirId = typeof raw.souvenirId === 'string' ? raw.souvenirId : '';
  if (souvenirKind === 'trail' && !TRAIL_SET.has(souvenirId)) { souvenirKind = ''; souvenirId = ''; }
  else if (souvenirKind === 'badge' && souvenirId !== TREE_TOP_BADGE_ID) { souvenirKind = ''; souvenirId = ''; }
  if (!souvenirKind) souvenirId = '';
  const archivedTrails = Array.isArray(raw.archivedTrails)
    ? [...new Set(raw.archivedTrails.filter(id => typeof id === 'string' && TRAIL_SET.has(id)))]
    : [];
  // Сувенир никогда не архивируется.
  const keepId = souvenirKind === 'trail' ? souvenirId : '';
  return {
    retiredAt,
    souvenirKind,
    souvenirId,
    archivedTrails: archivedTrails.filter(id => id !== keepId),
  };
}

// Два устройства могли убрать ёлку независимо: побеждает более ранняя запись,
// при совпадении времени — лексикографически меньший id сувенира (как в Адвенте).
// Архив объединяется; итоговый сувенир из объединения исключается.
// Записи разных сезонов не мерджатся: актуальна запись более позднего сезона
// (старая уборка прошлого года не должна закрывать текущий сезон).
export function mergeTreeRetireRecords(leftRaw, rightRaw) {
  const l = sanitizeTreeRetire(leftRaw);
  const r = sanitizeTreeRetire(rightRaw);
  if (!l) return r;
  if (!r) return l;
  const lSeason = treeSeasonYearAt(l.retiredAt);
  const rSeason = treeSeasonYearAt(r.retiredAt);
  if (lSeason !== rSeason) return lSeason > rSeason ? l : r;
  const rWins = r.retiredAt < l.retiredAt
    || (r.retiredAt === l.retiredAt && String(r.souvenirId) < String(l.souvenirId));
  const keep = rWins ? r : l;
  const union = [...new Set([...l.archivedTrails, ...r.archivedTrails])];
  const souvenir = keep.souvenirKind === 'trail' ? keep.souvenirId : '';
  return sanitizeTreeRetire({
    retiredAt: keep.retiredAt,
    souvenirKind: keep.souvenirKind,
    souvenirId: keep.souvenirId,
    archivedTrails: union.filter(id => id !== souvenir),
  });
}

// Прочитать запись из хранилища (для гардероба и прочих, кому нужен blob целиком).
export function readTreeRetire(storage) {
  try {
    if (!storage || typeof storage.getItem !== 'function') return null;
    const raw = storage.getItem(TREE_SEASONAL_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return sanitizeTreeRetire(parsed?.treeRetire);
  } catch {
    return null;
  }
}

// Сезонное состояние (объект `raid:seasonal`) — самый дешёвый источник правды,
// если оно уже загружено.
export function treeRetireOf(state) {
  return sanitizeTreeRetire(state?.treeRetire);
}

// Уборка действует только в своём сезоне: запись прошлого года не закрывает
// ёлку текущего сезона (иначе со второго года игрушки перестали бы падать).
export function isTreeRetired(state, nowMs = raidNowMs()) {
  const rec = treeRetireOf(state);
  return rec !== null && Number.isFinite(nowMs)
    && treeSeasonYearAt(rec.retiredAt) === treeSeasonYearAt(nowMs);
}

export function isTreeTrailArchived(id, retire, nowMs = raidNowMs()) {
  if (typeof id !== 'string' || !TRAIL_SET.has(id)) return false;
  const rec = retire === undefined ? null : sanitizeTreeRetire(retire);
  if (!rec) return false;
  if (isTreeArchiveExpired(nowMs, rec.retiredAt)) return false;
  return rec.archivedTrails.includes(id);
}

export function treeSouvenirId(retire) {
  const rec = retire === undefined ? null : sanitizeTreeRetire(retire);
  return rec?.souvenirId || '';
}
