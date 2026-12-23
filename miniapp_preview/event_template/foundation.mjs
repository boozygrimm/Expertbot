// Skeleton: holiday_foundation/your_event.mjs — dates and pure calendar
// helpers for the event. Copy, rename your_event, fill the dates.
// Playbook §23: DOWNLOAD_AT = START − 7 days, gates on BOTH ends.
import { raidNowMs } from '../src/dev_clock.js';

export const YOUR_EVENT_ID = 'your_event'; // TODO: stable id, e.g. 'summer_2027'
export const YOUR_EVENT_CYCLE_YEAR = 2027; // TODO

// TODO: exact UTC dates for this cycle.
export const YOUR_EVENT_DOWNLOAD_AT = Date.UTC(2027, 5, 24); // START − 7 days
export const YOUR_EVENT_START_AT = Date.UTC(2027, 6, 1);
export const YOUR_EVENT_END_AT = Date.UTC(2027, 7, 1);
// Optional: when the player may voluntarily retire the event (archive).
export const YOUR_EVENT_RETIRE_AT = Date.UTC(2027, 6, 20);

export function isYourEventNotStarted(nowMs = raidNowMs()) {
  return Number.isFinite(nowMs) && nowMs < YOUR_EVENT_START_AT;
}

export function isYourEventOver(nowMs = raidNowMs()) {
  return Number.isFinite(nowMs) && nowMs >= YOUR_EVENT_END_AT;
}

// The pack may be fetched from DOWNLOAD_AT through END_AT; after END the
// loader evicts its cache instead (playbook §23).
export function mayRequestYourEventPack(nowMs = raidNowMs()) {
  return Number.isFinite(nowMs)
    && nowMs >= YOUR_EVENT_DOWNLOAD_AT
    && nowMs < YOUR_EVENT_END_AT;
}
