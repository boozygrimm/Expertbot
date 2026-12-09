// February board loot has to coexist with released, strict v1–v4 run readers.
// In a saved checkpoint only, an old-compatible coin carries a reserved numeric
// appearance. The new client restores the original, protected ornament before
// gameplay. An old client can resume the raid: it sees an ordinary coin, not
// an unknown cell or a bogus New Year toy. If it spends that coin, the unpicked
// event drop is not awarded; it may later drop again as an unowned item.
//
// This numbering is part of the save format. Never reorder or reuse these IDs.
export const VALENTINE_SAVE_GIFTS_V1 = Object.freeze([
  'val_fire_rose', 'val_fire_lantern', 'val_fire_clockwork', 'val_fire_chocolates', 'val_fire_mittens',
  'val_air_balloon', 'val_air_bird', 'val_air_radios', 'val_air_compass', 'val_air_kite',
  'val_earth_bouquet', 'val_earth_teddy', 'val_earth_ring', 'val_earth_cookies', 'val_earth_cushion',
  'val_water_pearl', 'val_water_shell_box', 'val_water_globe', 'val_water_mugs', 'val_water_mirror',
]);

// Earlier game versions generate no coin appearance. Stay within their 1e12
// numeric validator and use an integer, so JSON and JS preserve every bit.
const MARKER_BASE = 900_000_000_000;
const MARKER_STRIDE = 100;

function encodeLoot(loot) {
  if (!loot || typeof loot !== 'object' || Array.isArray(loot)
      || Object.keys(loot).some(key => !['kind', 'id', 'year'].includes(key))
      || !Number.isInteger(loot.year) || loot.year < 1000 || loot.year > 9999) return null;
  let number = 0;
  if (loot.kind === 'gift') number = VALENTINE_SAVE_GIFTS_V1.indexOf(loot.id) + 1;
  else if (loot.kind === 'card' && typeof loot.id === 'string' && /^val_card_(0[1-9]|1[0-9]|2[0-9])$/.test(loot.id)) {
    number = 20 + Number(loot.id.slice(-2));
  }
  return number > 0 ? MARKER_BASE + loot.year * MARKER_STRIDE + number : null;
}

function decodeLoot(value) {
  if (!Number.isSafeInteger(value)) return null;
  const delta = value - MARKER_BASE;
  const year = Math.floor(delta / MARKER_STRIDE), number = delta % MARKER_STRIDE;
  if (year < 1000 || year > 9999 || number < 1 || number > 49) return null;
  return number <= 20
    ? { kind: 'gift', id: VALENTINE_SAVE_GIFTS_V1[number - 1], year }
    : { kind: 'card', id: `val_card_${String(number - 20).padStart(2, '0')}`, year };
}

export function saveValentineBoardCell(cell) {
  if (!cell || !Object.hasOwn(cell, 'valentineLoot')) return cell;
  const marker = encodeLoot(cell.valentineLoot);
  if (cell.type !== 'ornament' || marker === null || Object.hasOwn(cell, 'appearance')
      || Object.hasOwn(cell, 'ornamentId') || Object.hasOwn(cell, 'festiveGear') || Object.hasOwn(cell, 'isArtifact')) {
    throw new Error('Invalid February board cell');
  }
  const { valentineLoot, type, ...rest } = cell;
  return { ...rest, type: 'coin', appearance: marker };
}

export function restoreValentineBoardCell(cell, { committed = false } = {}) {
  const loot = cell?.type === 'coin' ? decodeLoot(cell.appearance) : null;
  if (!loot) return cell;
  const { appearance, type, ...rest } = cell;
  // An older client may have already selected this coin for a saved chain (or
  // marked it for removal). Finish that action as a coin, never invalidate the
  // raid or award a February item without a tap.
  if (committed || cell.matched) return { ...rest, type: 'coin' };
  return { ...rest, type: 'ornament', valentineLoot: loot };
}
