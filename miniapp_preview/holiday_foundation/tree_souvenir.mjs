// The six trails belong to the New Year tree, independently of Advent.
export const TREE_SOUVENIR_BACKUP_KEY = 'raid:tree-souvenir:v1';
export const TREE_TRAIL_IDS = Object.freeze([
  'trail_frost_mist', 'trail_stardust', 'trail_ember_comet',
  'trail_neon_blade', 'trail_sparkler', 'trail_firework',
]);

export function sanitizeTreeSouvenir(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !TREE_TRAIL_IDS.includes(value.id)
      || !Number.isSafeInteger(value.chosenAt) || value.chosenAt <= 0 || value.chosenAt > 9999999999999) return null;
  return { id: value.id, chosenAt: value.chosenAt };
}

// Two offline choices converge on the first; equal timestamps use the ID as
// a deterministic tie-breaker. A missing field from an old client is harmless.
export function mergeTreeSouvenirs(a, b) {
  const choices = [sanitizeTreeSouvenir(a), sanitizeTreeSouvenir(b)].filter(Boolean);
  choices.sort((x, y) => x.chosenAt - y.chosenAt || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  return choices[0] || null;
}
