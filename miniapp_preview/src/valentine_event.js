// Valentine event content layer. Progression and release gating are deliberately
// kept out of this module until their product rules have been confirmed.
import catalog from '../content/holidays/valentine/v1/cards.json';

const CARDS = Array.isArray(catalog?.cards) ? catalog.cards : [];
const BY_ID = new Map(CARDS.map(card => [card.id, card]));

export const VALENTINE_CATALOG_VERSION = Number(catalog?.schema) || 0;
export const VALENTINE_CARD_COUNT = CARDS.length;

export function getValentineCardById(id) {
  return BY_ID.get(String(id || '')) || null;
}

export function getValentineCardsForPilot(pilotId) {
  const id = String(pilotId || '');
  if (!id) return [];
  return CARDS.filter(card => card.pilot === id);
}

export function getValentinePilotIds() {
  return [...new Set(CARDS.map(card => card.pilot))];
}
