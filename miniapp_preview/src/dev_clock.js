// Dev-only clock and debug gate. In release builds and in browsers every
// export here degrades to a no-op: the shift is applied only when the native
// debug build injects `window.RaidDebug.toolsEnabled() === true`
// (MainActivity sets it via a JavaScript bridge only for BuildConfig.DEBUG).
// The offset is device-wide (not profile-scoped) and lives in localStorage.
export const DEV_CLOCK_KEY = 'raid:dev:clockOffsetMs';
const MAX_OFFSET_MS = 366 * 86_400_000;

export function isDevToolsEnabled() {
  try {
    return typeof window !== 'undefined'
      && !!window.RaidDebug
      && typeof window.RaidDebug.toolsEnabled === 'function'
      && window.RaidDebug.toolsEnabled() === true;
  } catch (ignored) {
    return false;
  }
}

function devStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch (ignored) {
    return null;
  }
}

export function getDevClockOffsetMs() {
  if (!isDevToolsEnabled()) return 0;
  const store = devStorage();
  if (!store) return 0;
  try {
    const raw = store.getItem(DEV_CLOCK_KEY);
    if (raw == null) return 0;
    const n = Number(raw);
    if (!Number.isFinite(n)) return 0;
    return Math.max(-MAX_OFFSET_MS, Math.min(MAX_OFFSET_MS, Math.trunc(n)));
  } catch (ignored) {
    return 0;
  }
}

export function setDevClockOffsetMs(ms) {
  const n = Math.max(-MAX_OFFSET_MS, Math.min(MAX_OFFSET_MS, Math.trunc(Number(ms) || 0)));
  if (isDevToolsEnabled()) {
    const store = devStorage();
    try {
      if (n === 0) store?.removeItem(DEV_CLOCK_KEY);
      else store?.setItem(DEV_CLOCK_KEY, String(n));
    } catch (ignored) { /* quota or privacy mode: keep the in-memory behaviour */ }
  }
  return n;
}

// "Now" for every calendar-driven system (Advent, tree event, Valentine,
// daily contract). Timestamps for cloud sync and combat timers stay real.
export function raidNowMs() {
  return Date.now() + getDevClockOffsetMs();
}

export function raidNow() {
  return new Date(raidNowMs());
}
