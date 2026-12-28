// Skeleton: src/your_event.js — holiday event module (annual cycles).
// Copy, rename your_event, fill the catalog. Structure mirrors the shipped
// spring/valentine runtimes so every surface lands in its usual place;
// the placement map lives in YOUR_EVENT_DOM below and in README.md
// («Карта размещения блоков»). Non-negotiables baked in (playbook §19):
//  - calendar gates on BOTH ends (sleep before START, closed after END),
//    resolved per cycle year by date — no hardcoded year anywhere;
//  - progress in per-year buckets; post-season (trail archive, souvenir
//    pick) anchored to the last FINISHED cycle, pickable until the next
//    event starts (owner decision 2026-12-24);
//  - banner/rows/modal/drop refuse outside the window even with an
//    active save; saves sleep, nothing is deleted;
//  - souvenir choice works WITHOUT the pack loaded (§19.7), the window
//    never opens empty or after settlement (§19.9);
//  - archived trails are enforced in the wardrobe (usable-only list,
//    equip guard, active/combat views) — wire the hooks in
//    init_onboarding.js, see README «Регистрация» step 6;
//  - retire record is season-scoped: last year's record never closes
//    this year's event (fix of 2026-12-24, tree precedent);
//  - dev seeding sets EXACTLY N and only inside the pack window (§19.11).
import { PROFILE_PREFIX, profileStorage } from './profile_visuals.js';
import { isEn } from './i18n.js';
import { COSMETIC_TRAILS, equipCosmetic, readCosmeticsState, unlockCosmeticId } from './advent_cosmetics.js';
import {
  YOUR_EVENT_DOWNLOAD_AT, YOUR_EVENT_START_AT, YOUR_EVENT_PROGRESS_KEY, YOUR_EVENT_TRAIL_IDS,
  isYourEventOver,
  mayRequestYourEventPack, readYourEventProgress, recordYourEventTrailSouvenir,
  sanitizeYourEventRetire, yourEventBucket, yourEventCalendar,
  yourEventCycleYearAt, yourEventDates, yourEventFinishedCycleYearAt,
  yourEventSouvenirCycleYearAt,
  readYourEventRetire, writeYourEventRetire, isYourEventRetired,
  isYourEventTrailArchivedByRetire,
} from '../holiday_foundation/your_event.mjs';
import {
  getYourEventAssetUrl, getYourEventPackStatus,
  initYourEventPackLoader, isYourEventDevelopmentPreview,
} from './your_event_pack.mjs';
import { isDevToolsEnabled, raidNowMs } from './dev_clock.js';

const cycleYear = (nowMs = raidNowMs()) => yourEventCycleYearAt(nowMs);
const finishedCycleYearAt = nowMs => yourEventFinishedCycleYearAt(nowMs);
const souvenirCycleYearAt = (nowMs = raidNowMs()) => yourEventSouvenirCycleYearAt(nowMs);

// --- DOM placement map (single source; README mirrors this table) ----------
// Garage hosts live in raid_magitech.html inside .picker-main, in this
// order: scene decor (right after the snow canvas) ... comms bar,
// tree banner host, YOUR row + pending row, then .picker-grid. Modals
// live at the end of <body> before the bundle <script>, each its own
// overlay div (spring precedent) sharing the card shell CSS.
export const YOUR_EVENT_DOM = Object.freeze({
  scene: 'garage-your-event-scene',          // absolute decor layer, z under content
  row: 'your-event-garage-row',              // in-flow garage row (button + music)
  button: 'your-event-garage-button',        // opens the main modal
  label: 'your-event-garage-label',
  progress: 'your-event-garage-progress',    // "n/max" meta line inside the button
  pending: 'your-event-garage-pending',      // static "cooking" row before activation
  pendingLabel: 'your-event-garage-pending-label',
  musicButton: 'your-event-music-btn',       // optional; delete if no music
  musicArt: 'your-event-music-art',
  modal: 'your-event-modal',                 // main event window
  modalTitle: 'your-event-modal-title',
  modalClose: 'your-event-close',
  tabs: 'your-event-tabs',
  body: 'garage-your-event-banner',          // NOTE: shipped modules reuse this id for the modal body
  finalModal: 'your-event-final-modal',
  finalTitle: 'your-event-final-title',
  finalBody: 'your-event-final-body',
  finalClose: 'your-event-final-close',
  souvenirModal: 'your-event-souvenir-modal',
  souvenirTitle: 'your-event-souvenir-title',
  souvenirBody: 'your-event-souvenir-body',
  souvenirClose: 'your-event-souvenir-close',
  // Optional extra overlays (spring capsule/surprise precedent): separate
  // .your-event-modal shells, one per dialog kind. Add ids here as used.
});

function text(ru, en) { return isEn() ? en : ru; }
function el(id) { return typeof document === 'undefined' ? null : document.getElementById(id); }

// --- catalog (TODO: your items, thresholds, trail rewards) ------------------
export const YOUR_EVENT_ITEMS = Object.freeze([
  // { id: 'item_01', ... },
]);
export const YOUR_EVENT_ITEM_IDS = Object.freeze(YOUR_EVENT_ITEMS.map(item => item.id));

// Trail rewards: threshold on the main counter, claimed from the card.
// ids MUST exist in COSMETIC_TRAILS and in YOUR_EVENT_TRAIL_IDS (foundation).
export const YOUR_EVENT_TRAIL_REWARDS = Object.freeze([
  // { id: 'trail_your_event_a', metric: 'items', threshold: 5, titleRu: '...', titleEn: '...' },
]);

// --- per-year bucket storage -------------------------------------------------
// Bucket fields (unknown fields preserved on write):
//   stage: 'none' | 'artifact_found' | 'active'   (story machine, TODO-tune)
//   items: [collected ids]                        (the main collection)
//   startedAt, completedAt                        (timestamps, 0/absent = unset)
//   claimedTrails: [trail ids claimed from cards]
//   trailSouvenirs: [ids recorded at claim time]  (souvenir shortlist)
//   selectedTrailId: '' | id                      (the settled souvenir)
// One isolated copy per profile; neither the uploader nor profile migration
// should ever see a preset. The foundation keeps retire and years in one key.
const previews = new Map();
export function yourEventSyncPaused() { return previews.has(PROFILE_PREFIX); }
function eventStorage() {
  const profile = PROFILE_PREFIX;
  if (!previews.has(profile)) return profileStorage;
  return {
    getItem: () => previews.get(profile),
    setItem: (_, raw) => previews.set(profile, raw),
  };
}
function readBucket(year = cycleYear()) {
  const progress = readYourEventProgress(eventStorage());
  if (!progress.ok) return { ok: false, progress, bucket: {} };
  return { ok: true, progress, bucket: yourEventBucket(progress.data, year) };
}
function writeBucket(patch, year = cycleYear(), preview = false) {
  const state = readBucket(year);
  if (!state.ok) return { ok: false };
  const data = state.progress.data;
  data.years[String(year)] = { ...state.bucket, ...(patch || {}) };
  try {
    const raw = JSON.stringify(data);
    if (preview) previews.set(PROFILE_PREFIX, raw);
    else eventStorage().setItem(YOUR_EVENT_PROGRESS_KEY, raw);
  }
  catch (ignored) { return { ok: false }; }
  return { ok: true, bucket: data.years[String(year)] };
}
function collection(year = cycleYear()) {
  const { bucket } = readBucket(year);
  const owned = new Set((Array.isArray(bucket.items) ? bucket.items : []).filter(id => YOUR_EVENT_ITEM_IDS.includes(id)));
  return { ids: [...owned], count: owned.size };
}
function isPlayerYourEventComplete(year = cycleYear()) {
  const { bucket } = readBucket(year);
  return Number.isSafeInteger(bucket.completedAt) && bucket.completedAt > 0;
}

// --- hooks (cloud sync / garage repaint live in init_onboarding) ----------
let hooks = {};
export function registerYourEventHooks(next) { hooks = { ...hooks, ...(next || {}) }; }
function progressChanged() {
  try { if (!yourEventSyncPaused()) hooks.onProgressChanged?.(); } catch (ignored) { /* storage/sync failure must not block the garage UI */ }
  refreshYourEventUi();
}

function previewEnabled() { return isDevToolsEnabled() || isYourEventDevelopmentPreview(); }
export function isYourEventEventWindow(nowMs = raidNowMs()) {
  return (nowMs >= YOUR_EVENT_START_AT || previewEnabled()) && yourEventCalendar(cycleYear(nowMs), nowMs).canDropOrCollectLoot;
}
export function isYourEventPackWindow(nowMs = raidNowMs()) {
  return (nowMs >= YOUR_EVENT_DOWNLOAD_AT || previewEnabled()) && mayRequestYourEventPack(nowMs);
}

// --- retire record (season-scoped; stored in the progress blob) -------------
function readRetire() { return readYourEventRetire(eventStorage()); }

export function maybeAutoRetireYourEvent(nowMs = raidNowMs()) {
  if (!Number.isFinite(nowMs) || (nowMs < YOUR_EVENT_START_AT && !previewEnabled()) || !isYourEventOver(nowMs)) return false;
  const record = readRetire();
  if (isYourEventRetired(record, nowMs)) return false;
  const { bucket } = readBucket(cycleYear(nowMs));
  const owned = new Set(readCosmeticsState().unlocked || []);
  const ownedTrails = YOUR_EVENT_TRAIL_IDS.filter(id => owned.has(id));
  if (bucket.stage !== 'active' && !ownedTrails.length) return false;
  // A pre-existing record from an earlier season with NO souvenir picked
  // yet is replaced here: the pick window of that cycle closed when this
  // event started. A record WITH a souvenir is likewise superseded — the
  // cosmetic unlock itself stays in the wardrobe forever.
  const saved = writeYourEventRetire(eventStorage(), sanitizeYourEventRetire({
    retiredAt: nowMs, souvenirKind: '', souvenirId: '', archivedTrails: ownedTrails,
  }));
  if (!saved.ok) return false;
  dropArchivedYourEventTrail();
  return true;
}

// One-time souvenir pick from the retire record (tree precedent). The
// retire-souvenir and the finished-cycle trail souvenir are the same pick
// in spirit; shipped events use ONE of the two mechanisms — pick yours in
// the questionnaire and delete the other. (Spring/valentine use the
// per-cycle trail souvenir below; the tree uses this retire record pick.)
export function chooseYourEventRetireSouvenir(kind, id) {
  const rec = sanitizeYourEventRetire(readRetire());
  if (!rec || rec.souvenirKind) return false;
  const owned = new Set(readCosmeticsState().unlocked || []);
  if (kind !== 'trail' || !YOUR_EVENT_TRAIL_IDS.includes(id) || !owned.has(id)) return false;
  const saved = writeYourEventRetire(eventStorage(), { ...rec, souvenirKind: 'trail', souvenirId: id });
  if (!saved.ok) return false;
  progressChanged();
  return true;
}

// --- trail rewards & the finished-cycle souvenir pick -----------------------
export function getYourEventTrailRewardProgress(year = cycleYear()) {
  const { bucket } = readBucket(year);
  const { count } = collection(year);
  const claimed = new Set(Array.isArray(bucket.claimedTrails) ? bucket.claimedTrails : []);
  const selectedTrailId = typeof bucket.selectedTrailId === 'string' ? bucket.selectedTrailId : '';
  const cosmetics = readCosmeticsState();
  return YOUR_EVENT_TRAIL_REWARDS.map(reward => ({
    ...reward,
    current: Math.min(count, reward.threshold),
    percent: Math.min(100, Math.round(count / reward.threshold * 100)),
    ready: count >= reward.threshold || claimed.has(reward.id),
    selected: selectedTrailId === reward.id,
    owned: claimed.has(reward.id) || cosmetics.unlocked.includes(reward.id),
    equipped: cosmetics.equipped.trail === reward.id,
  }));
}

function grantYourEventTrail(trailId, year = cycleYear()) {
  const { bucket } = readBucket(year);
  const claimed = new Set(Array.isArray(bucket.claimedTrails) ? bucket.claimedTrails : []);
  let dirty = false;
  if (!claimed.has(trailId)) { claimed.add(trailId); dirty = true; }
  if (!yourEventSyncPaused() && !readCosmeticsState().unlocked.includes(trailId)) {
    if (unlockCosmeticId(trailId, { sync: true })) dirty = true;
  }
  if (dirty) {
    const trailSouvenirs = [...new Set([...(bucket.trailSouvenirs || []), trailId])];
    if (!writeBucket({ claimedTrails: [...claimed], trailSouvenirs }, year).ok) return false;
  }
  return dirty;
}

// The mockup claims a trail from its card: threshold is the condition, the
// tap records the trail into the souvenir shortlist (trailSouvenirs) even
// if live counters later read low.
export function claimYourEventTrailReward(id) {
  if (!canPlay() || readBucket().bucket.stage !== 'active') return false;
  const reward = getYourEventTrailRewardProgress().find(item => item.id === id);
  if (!reward?.ready || reward.owned || !COSMETIC_TRAILS[id]) return false;
  if (!grantYourEventTrail(id)) return false;
  progressChanged();
  return true;
}

// After the finished cycle ends, a trail stays usable only if it was picked
// as that cycle's souvenir; everything else is archived — until the NEXT
// event starts, when the new cycle's own rules take over (during the event
// itself nothing is archived). The retire record archives additionally
// until the next cycle start (tree rules).
export function isYourEventTrailArchived(id, nowMs = raidNowMs()) {
  if (!YOUR_EVENT_TRAIL_IDS.includes(id)) return false;
  if (!Number.isFinite(nowMs)) return false;
  if (isYourEventTrailArchivedByRetire(id, readRetire(), nowMs)) return true;
  const finished = finishedCycleYearAt(nowMs);
  if (nowMs >= yourEventDates(finished + 1).startAt) return false;
  const { bucket } = readBucket(finished);
  const chosen = typeof bucket.selectedTrailId === 'string' ? bucket.selectedTrailId : '';
  return id !== chosen;
}

function dropArchivedYourEventTrail() {
  if (yourEventSyncPaused()) return;
  const worn = readCosmeticsState().equipped.trail;
  if (!worn || !isYourEventTrailArchived(worn)) return;
  equipCosmetic('trail', '');
}

export function yourEventSouvenirChoices(year = cycleYear()) {
  const { bucket } = readBucket(year);
  const recorded = new Set(Array.isArray(bucket.trailSouvenirs) ? bucket.trailSouvenirs : []);
  return getYourEventTrailRewardProgress(year)
    .filter(reward => reward.ready || recorded.has(reward.id));
}

export function isYourEventSouvenirPending(nowMs = raidNowMs()) {
  const year = souvenirCycleYearAt(nowMs);
  if (nowMs < yourEventDates(year).endAt && !isPlayerYourEventComplete(year)) return false;
  const settled = getYourEventTrailRewardProgress(year).some(reward => reward.selected);
  return !settled && yourEventSouvenirChoices(year).length > 0;
}

export function chooseYourEventSouvenir(id, nowMs = raidNowMs()) {
  if (!isYourEventSouvenirPending(nowMs)) return false;
  const current = cycleYear(nowMs);
  const year = souvenirCycleYearAt(nowMs);
  const afterGlobalEnd = nowMs >= yourEventDates(year).endAt;
  // The pick only writes the bucket and the cosmetics unlock, renders no
  // pack art — an unloaded pack must not make the button dead (§19.7).
  if (year === current && !isPlayerYourEventComplete(current) && !afterGlobalEnd) return false;
  const availableTrailIds = yourEventSouvenirChoices(year).map(item => item.id);
  if (!availableTrailIds.includes(id) || !COSMETIC_TRAILS[id]) return false;
  const saved = recordYourEventTrailSouvenir(eventStorage(), {
    year, selectedTrailId: id, availableTrailIds,
  });
  if (!saved.ok) return false;
  if (!yourEventSyncPaused() && !readCosmeticsState().unlocked.includes(id) && !unlockCosmeticId(id, { sync: true })) return false;
  grantYourEventTrail(id, year);
  progressChanged();
  return true;
}

// Archive list for the wardrobe entry of a finished cycle. Returns null
// while the next event runs (the current cycle owns its trails then).
export function yourEventTrailSouvenirArchive({ nowMs = raidNowMs(), trailIds = [] } = {}) {
  if (!Number.isFinite(nowMs)) return null;
  const finished = finishedCycleYearAt(nowMs);
  if (nowMs >= yourEventDates(finished + 1).startAt) return null;
  if (!Array.isArray(trailIds)) return [];
  return [...new Set(trailIds.filter(id => YOUR_EVENT_TRAIL_IDS.includes(id)))];
}

// Voluntary completion: inside [RETIRE_AT, END_AT) of the current cycle
// (or [START_AT, END_AT) when no retire window is configured).
export function completeYourEvent(nowMs = raidNowMs()) {
  const year = cycleYear(nowMs);
  const dates = yourEventDates(year);
  const opensAt = dates.retireAt ?? dates.startAt;
  if (!isYourEventEventWindow(nowMs) || readBucket(year).bucket.stage !== 'active' || nowMs < opensAt || nowMs >= dates.endAt) {
    return { ok: false, reason: 'outside_completion_window' };
  }
  if (isPlayerYourEventComplete(year)) return { ok: true, changed: false };
  const saved = writeBucket({ completedAt: Math.floor(nowMs) }, year);
  if (!saved.ok) return { ok: false, reason: 'storage_unavailable' };
  progressChanged();
  hooks.onCalendarChanged?.();
  return { ok: true, changed: true };
}

// --- board drops (TODO: your drop table) -------------------------------------
// Wire this into board refresh AND checkpoint restore. Missing art, offline
// mode or a slow pack are not reasons to consume a pending drop.
export function isExpiredYourEventLoot(loot, nowMs = raidNowMs()) {
  return nowMs >= yourEventDates(loot.year).endAt || isPlayerYourEventComplete(loot.year);
}
function canPlay(nowMs = raidNowMs()) {
  return isYourEventEventWindow(nowMs) && !isPlayerYourEventComplete(cycleYear(nowMs))
    && !isYourEventRetired(readRetire(), nowMs) && getYourEventPackStatus().state === 'ready';
}
export function rollYourEventBoardDrop() {
  if (!canPlay()) return null;
  const { bucket } = readBucket();
  if (bucket.stage !== 'active') return null;
  // TODO: roll your loot cells ({ kind, id, year: cycleYear() }); loot from
  // a previous cycle must be refused by the collector (year check).
  return null;
}

// --- garage + modal rendering -------------------------------------------------
// Visibility rules (one refresh, every surface):
//   scene    : live (stage active, inside the calendar window)
//   pending  : story stage 'artifact_found' (pre-activation teaser)
//   row/btn  : stage 'active', not retired this cycle, window not closed;
//              after END the rows leave the garage entirely — the souvenir
//              entry lives in the wardrobe («Облик») from then on.
//   modal    : refuses before START and after END (the wardrobe souvenir
//              window is a separate modal and stays reachable).
function garageEl(id) { return el(id); }

export function refreshYourEventUi() {
  const nowMs = raidNowMs();
  const { bucket } = readBucket();
  const available = canPlay(nowMs);
  const live = available && bucket.stage === 'active';
  if (!live) closeYourEventModal();
  const scene = garageEl(YOUR_EVENT_DOM.scene);
  if (scene) scene.hidden = !live;
  const pending = garageEl(YOUR_EVENT_DOM.pending);
  if (pending) pending.hidden = bucket.stage !== 'artifact_found' || !available;
  const row = garageEl(YOUR_EVENT_DOM.row);
  const button = garageEl(YOUR_EVENT_DOM.button);
  const showRow = live;
  if (row) row.hidden = !showRow;
  if (button) button.hidden = !showRow;
  const progress = garageEl(YOUR_EVENT_DOM.progress);
  if (progress) {
    progress.textContent = showRow ? `${collection().count}/${YOUR_EVENT_ITEM_IDS.length}` : '';
  }
  // TODO: music button/art visibility (pack-gated, like spring/valentine).
}

// Modal tabs: showcase first, then the event's own surfaces. Tab buttons
// carry data-your-event-tab; the tabs bar stays hidden until the event is
// live. Archived souvenirs use the separate wardrobe modal.
export const YOUR_EVENT_TABS = Object.freeze(['showcase', 'items', 'quests']); // TODO: your tabs
let activeTab = 'showcase';

// Pair with the scoped CSS in README. The renderer marks every sample card
// with data-your-event-trail; tab changes and visibility reset the observer.
let trailObserver;
function observeTrailCards(body) {
  trailObserver?.disconnect();
  const cards = body?.querySelectorAll?.('[data-your-event-trail]') || [];
  for (const card of cards) card.classList.remove('is-motion-visible');
  if (!cards.length || typeof IntersectionObserver !== 'function' || document.hidden
      || document.documentElement.dataset.raidMotion === 'off'
      || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const { deviceMemory, hardwareConcurrency } = window.navigator;
  if ((deviceMemory > 0 && deviceMemory <= 2) || (hardwareConcurrency > 0 && hardwareConcurrency <= 2)) return;
  trailObserver = new IntersectionObserver(entries => {
    for (const entry of entries) {
      entry.target.classList.toggle('is-motion-visible', entry.isIntersecting && !document.hidden);
    }
  }, { threshold: 0.2 });
  for (const card of cards) trailObserver.observe(card);
}

function renderYourEventTabBody(body, tab) {
  // TODO: one renderer per tab. Bodies are plain innerHTML/element builds
  // inside .your-event-body (overflow-y:auto — see README heights table).
  if (tab === 'items') return;
  if (tab === 'quests') return;
  // showcase: hero art (pack URL may be '' — keep the glyph fallback), the
  // main counter, trail reward cards and the finish controls.
}

export function openYourEventModal(tab = 'showcase') {
  if (!canPlay() || readBucket().bucket.stage !== 'active') return false;
  const modal = garageEl(YOUR_EVENT_DOM.modal);
  if (!modal) return false;
  activeTab = YOUR_EVENT_TABS.includes(tab) ? tab : 'showcase';
  const { bucket } = readBucket();
  const retired = isYourEventRetired(readRetire());
  const tabsEl = garageEl(YOUR_EVENT_DOM.tabs);
  if (tabsEl) {
    tabsEl.hidden = bucket.stage !== 'active' || retired;
    tabsEl.querySelectorAll('[data-your-event-tab]').forEach(btn => {
      const on = btn.dataset.yourEventTab === activeTab;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-selected', String(on));
    });
  }
  const body = garageEl(YOUR_EVENT_DOM.body);
  if (body) body.replaceChildren();
  if (body) renderYourEventTabBody(body, activeTab);
  modal.hidden = false;
  observeTrailCards(body);
  return true;
}

export function closeYourEventModal() {
  trailObserver?.disconnect();
  const modal = garageEl(YOUR_EVENT_DOM.modal);
  if (modal) modal.hidden = true;
}

// Finale + souvenir windows: never open empty, never after settlement.
export function openYourEventSouvenirModal() {
  if (!isYourEventSouvenirPending()) return false;
  const modal = garageEl(YOUR_EVENT_DOM.souvenirModal);
  const body = garageEl(YOUR_EVENT_DOM.souvenirBody);
  if (!modal || !body) return false;
  // TODO: render one button per yourEventSouvenirChoices(souvenirCycleYearAt())
  // choice; each button calls chooseYourEventSouvenir(id). Works with no
  // pack loaded (§19.7) — buttons write storage only.
  modal.hidden = false;
  return true;
}

export function yourEventArtUrl(id) {
  return getYourEventAssetUrl(id); // '' until the pack is ready — consumers hide the art
}

// --- dev seeding (panel registry in dev_tools.js DEV_EVENT_BLOCKS) ----------
// Uniform contract: reader reports { pack, inWindow, ... }; apply refuses
// outside the pack window; the exact-N seeding writes the CURRENT cycle.
export function applyDevYourEventProgress({ items } = {}) {
  if (!isDevToolsEnabled()) return { ok: false, reason: 'dev_disabled' };
  if (!isYourEventPackWindow()) return { ok: false, reason: 'not_in_window' };
  if (getYourEventPackStatus().state !== 'ready') return { ok: false, reason: 'pack_missing' };
  const want = Math.max(0, Math.min(YOUR_EVENT_ITEM_IDS.length, Math.trunc(Number(items) || 0)));
  const { bucket } = readBucket();
  const patch = { completedAt: null, items: YOUR_EVENT_ITEM_IDS.slice(0, want) }; // exactly N, never N+2
  if (want > 0 && bucket.stage !== 'active') {
    patch.stage = 'active';
    patch.startedAt = raidNowMs();
  }
  if (want === 0) { patch.stage = 'none'; patch.startedAt = 0; }
  const saved = writeBucket(patch, cycleYear(), true);
  if (!saved.ok) return { ok: false, reason: 'storage_unavailable' };
  progressChanged();
  return { ok: true, items: want };
}

export function readDevYourEventProgress() {
  return {
    pack: getYourEventPackStatus().state,
    inWindow: isYourEventPackWindow(),
    items: collection().count,
  };
}

// --- init ----------------------------------------------------------------------
export function initYourEvent() {
  initYourEventPackLoader();
  if (typeof window !== 'undefined' && !window.__RAID_YOUR_EVENT_UI_BOUND__) {
    window.__RAID_YOUR_EVENT_UI_BOUND__ = true;
    garageEl(YOUR_EVENT_DOM.button)?.addEventListener?.('click', () => openYourEventModal());
    garageEl(YOUR_EVENT_DOM.tabs)?.querySelectorAll('[data-your-event-tab]').forEach(btn => {
      btn.addEventListener('click', () => openYourEventModal(btn.dataset.yourEventTab));
    });
    document.addEventListener('visibilitychange', () => {
      if (garageEl(YOUR_EVENT_DOM.modal)?.hidden === false) observeTrailCards(garageEl(YOUR_EVENT_DOM.body));
    });
    garageEl(YOUR_EVENT_DOM.modalClose)?.addEventListener?.('click', closeYourEventModal);
    garageEl(YOUR_EVENT_DOM.souvenirClose)?.addEventListener?.('click', () => {
      const modal = garageEl(YOUR_EVENT_DOM.souvenirModal);
      if (modal) modal.hidden = true;
    });
    window.addEventListener('raid:your-event-pack-status', () => {
      maybeAutoRetireYourEvent();
      refreshYourEventUi();
      dropArchivedYourEventTrail();
      hooks.onCalendarChanged?.();
    });
  }
  try { dropArchivedYourEventTrail(); } catch (ignored) { /* cosmetic cleanup is best-effort */ }
  try { maybeAutoRetireYourEvent(); } catch (ignored) { /* cosmetic cleanup is best-effort */ }
  refreshYourEventUi();
}
