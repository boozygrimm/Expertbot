// Working-preview conditions, NOT approved release balance. Progress is
// derived from the saved gift collection; there is no separate winter state,
// claim flag or reward that can get out of sync across devices.
import { valentineGiftIds } from './valentine.mjs';

export const VALENTINE_LIGHT_TASKS = Object.freeze([
  { id: 'display', metric: 'gifts', target: 1 },
  { id: 'left-gallery', metric: 'gifts', target: 3 },
  { id: 'right-gallery', metric: 'regions', target: 2 },
  { id: 'arch', metric: 'gifts', target: 8 },
  { id: 'pillars', metric: 'regions', target: 3 },
  { id: 'upper-gallery', metric: 'gifts', target: 12 },
  { id: 'floor', metric: 'gifts', target: 16 },
  // The complete collection has its own final projector and heart.
  { id: 'finale', metric: 'gifts', target: 20 },
].map(Object.freeze));

export function getValentineLightStatus(catalog, collectedIds) {
  const known = valentineGiftIds(catalog);
  if (!known || !Array.isArray(collectedIds)) return null;
  const owned = new Set(collectedIds.filter(id => known.has(id)));
  // Regions mean the gifts' catalog/shelf regions, not the drop location:
  // the initial music box can be found in any region but belongs to Temple.
  const regions = catalog.regions.filter(region => region.gifts.some(gift => owned.has(gift.id))).length;
  const zones = VALENTINE_LIGHT_TASKS.map(task => {
    const current = Math.min(task.target, task.metric === 'regions' ? regions : owned.size);
    return { ...task, current, lit: current >= task.target };
  });
  return { zones, lit: zones.filter(zone => zone.lit).length, total: zones.length };
}
