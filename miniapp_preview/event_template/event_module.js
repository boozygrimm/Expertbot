// Skeleton: src/your_event.js — holiday event module.
// Copy, rename, fill the catalog. Non-negotiables baked in (playbook §19):
//  - calendar gates on BOTH ends (sleep before START, closed after END);
//  - banner/modal/drop refuse outside the window even with an active save;
//  - souvenir choice works WITHOUT the pack loaded (§19.7);
//  - the souvenir window never opens empty or after settlement (§19.9);
//  - dev seeding sets EXACTLY N and only inside the pack window (§19.11).
import { profileStorage } from './profile_visuals.js';
import { isDevToolsEnabled, raidNowMs } from './dev_clock.js';
import {
  YOUR_EVENT_END_AT, YOUR_EVENT_START_AT,
  isYourEventNotStarted, isYourEventOver, mayRequestYourEventPack,
} from '../holiday_foundation/your_event.mjs';
import {
  ensureYourEventPack, getYourEventAssetUrl, getYourEventPackStatus, initYourEventPackLoader,
} from './your_event_pack.mjs';

const PROGRESS_KEY = 'raid:your_event:v1'; // TODO: unique storage key + version

// TODO: the event catalog. Main counter is usually 0..20 items.
export const YOUR_EVENT_ITEMS = Object.freeze([
  // { id: 'item_01', ... },
]);
export const YOUR_EVENT_ITEM_IDS = Object.freeze(YOUR_EVENT_ITEMS.map(item => item.id));

// TODO: souvenir trails (ids must exist in COSMETIC_TRAILS).
export const YOUR_EVENT_TRAILS = Object.freeze(['trail_your_event_a']);

export function defaultYourEventState() {
  return {
    stage: 'none', // none -> active -> done (your own machine here)
    items: [],
    startedAt: 0,
    souvenirId: '', // settled pick; empty = still pending
  };
}

export function sanitizeYourEventState(raw) {
  const base = defaultYourEventState();
  if (!raw || typeof raw !== 'object') return base;
  const ids = new Set(YOUR_EVENT_ITEM_IDS);
  return {
    stage: ['none', 'active', 'done'].includes(raw.stage) ? raw.stage : 'none',
    items: Array.isArray(raw.items) ? [...new Set(raw.items.filter(id => ids.has(id)))] : [],
    startedAt: Number.isFinite(Number(raw.startedAt)) ? Number(raw.startedAt) : 0,
    souvenirId: YOUR_EVENT_TRAILS.includes(raw.souvenirId) ? raw.souvenirId : '',
  };
}

export function readYourEventState(storage = profileStorage) {
  try {
    return sanitizeYourEventState(JSON.parse(storage.getItem(PROGRESS_KEY) || 'null'));
  } catch (ignored) { return defaultYourEventState(); }
}

export function writeYourEventState(state, storage = profileStorage) {
  try { storage.setItem(PROGRESS_KEY, JSON.stringify(sanitizeYourEventState(state))); } catch (ignored) {}
}

// --- calendar gates -------------------------------------------------------
// One predicate bundle used by every surface: drop roll, garage banner,
// garage overlay, modal open. A save earned in-season simply sleeps
// before START and after END; nothing is deleted.

export function isYourEventLive(state = readYourEventState()) {
  return state.stage === 'active' && !isYourEventNotStarted() && !isYourEventOver();
}

// The dev-panel window: same predicate as the loader's fetch window.
// Uniform panel contract — every seasonal slider lives only inside its
// pack window with a ready pack (see dev_tools.js registry registration).
export function isYourEventPackWindow(nowMs = raidNowMs()) {
  return mayRequestYourEventPack(nowMs);
}

// Board drop hook: return null outside the window, whatever the save says.
// (Fortune-cookie-style side drops are a separate explicit decision.)
export function rollYourEventBoardDrop() {
  const state = readYourEventState();
  if (!isYourEventLive(state)) return null;
  // TODO: your drop table, caps and pacing.
  return null;
}

// --- souvenir (must work with NO pack loaded) ------------------------------

// Rewards the player may pick right now: live-ready rewards UNION rewards
// already recorded in the save. Never gated on pack state.
export function yourEventSouvenirChoices(state = readYourEventState()) {
  // TODO: build from your progress; include already-recorded trail ids.
  return YOUR_EVENT_TRAILS.filter(id => state.items.length > 0);
}

export function isYourEventSouvenirPending(state = readYourEventState()) {
  return !state.souvenirId && yourEventSouvenirChoices(state).length > 0;
}

export function chooseYourEventSouvenir(id, state = readYourEventState()) {
  // No pack-state requirement here (§19.7). The schedule/spec decides
  // whether the pick is permanent; once settled it never reopens.
  if (state.souvenirId) return { ok: false, reason: 'settled' };
  if (!yourEventSouvenirChoices(state).includes(id) || !YOUR_EVENT_TRAILS.includes(id)) {
    return { ok: false, reason: 'not_available' };
  }
  state.souvenirId = id;
  writeYourEventState(state);
  refreshYourEventUi();
  return { ok: true };
}

export function openYourEventSouvenirModal() {
  // Never opens empty or after settlement (§19.9).
  if (!isYourEventSouvenirPending()) return false;
  // TODO: render the modal (choices from yourEventSouvenirChoices).
  return true;
}

// --- art consumers ---------------------------------------------------------
// Every consumer must survive an empty URL (pack not loaded yet):
// hide the art, keep the logic. Board cells get a glyph fallback.

export function yourEventArtUrl(id) {
  return getYourEventAssetUrl(id); // '' until the pack is ready
}

// --- dev seeding (panel registry in dev_tools.js) --------------------------

export function applyDevYourEventProgress({ items } = {}) {
  if (!isDevToolsEnabled()) return { ok: false, reason: 'dev_disabled' };
  if (!isYourEventPackWindow()) return { ok: false, reason: 'not_in_window' };
  const state = readYourEventState();
  const want = Math.max(0, Math.min(YOUR_EVENT_ITEM_IDS.length, Math.trunc(Number(items) || 0)));
  state.items = YOUR_EVENT_ITEM_IDS.slice(0, want); // exactly N, never N+2
  state.stage = want > 0 ? 'active' : 'none';
  if (want > 0 && !state.startedAt) state.startedAt = raidNowMs();
  if (want === 0) state.startedAt = 0;
  writeYourEventState(state);
  refreshYourEventUi();
  return { ok: true, items: state.items.length };
}

export function readDevYourEventProgress() {
  const state = readYourEventState();
  return { pack: getYourEventPackStatus().state, items: state.items.length, inWindow: isYourEventPackWindow() };
}

// --- UI refresh + init ------------------------------------------------------

export function refreshYourEventUi() {
  // TODO: repaint banner/overlay/modal from readYourEventState() + gates.
  // Banner hidden when !live && no pending souvenir; overlay hidden when
  // the event sleeps; wardrobe entry shown only while souvenir pending.
}

export function initYourEvent() {
  initYourEventPackLoader();
  if (typeof window !== 'undefined' && !window.__RAID_YOUR_EVENT_UI_BOUND__) {
    window.__RAID_YOUR_EVENT_UI_BOUND__ = true;
    window.addEventListener('raid:your-event-pack-status', () => refreshYourEventUi());
  }
  refreshYourEventUi();
}

export { YOUR_EVENT_START_AT, YOUR_EVENT_END_AT };
