// The server owns these reserved IDs. Keep the mapping in sync with
// raid_leaderboard_rivals.py so older saved challenges display current names.
export function reservedPilotCallsign(id) {
  if (!Number.isSafeInteger(id)) return null;
  const index = -10000000001 - id;
  if (index < 0 || index >= 32) return null;
  return `Пилот #${String((5839 + 6307 * index) % 10000).padStart(4, '0')}`;
}
