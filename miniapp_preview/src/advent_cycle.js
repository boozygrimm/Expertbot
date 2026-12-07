// The original published packs are immutable. From December 2027 onward the
// same seasonal artwork, stories and star rules form an offline annual cycle.
// No remote index is extended for older builds that do not know annual awards.
import JANUARY from '../content/advent/2027-01-v2.json';
import FEBRUARY from '../content/advent/2027-02-v2.json';
import MARCH from '../content/advent/2027-03.json';
import APRIL from '../content/advent/2027-04.json';
import MAY from '../content/advent/2027-05.json';
import JUNE from '../content/advent/2027-06.json';
import JULY from '../content/advent/2027-07.json';
import AUGUST from '../content/advent/2027-08.json';
import SEPTEMBER from '../content/advent/2027-09.json';
import OCTOBER from '../content/advent/2027-10.json';
import NOVEMBER from '../content/advent/2027-11.json';
import REWARD_FIXES from '../content/advent/reward_fixes.json';
import STAR_SCHEDULE_FIXES from '../content/advent/star_schedule_fixes.json';

export const FIRST_RECURRING_MONTH = '2027-12';
const TEMPLATES = [null, JANUARY, FEBRUARY, MARCH, APRIL, MAY, JUNE, JULY, AUGUST, SEPTEMBER, OCTOBER, NOVEMBER];

// The two original winter files contain retired event trails. Apply the same
// correction as the downloader before using a template, including its text.
function correctedTemplate(template) {
  const copy = JSON.parse(JSON.stringify(template));
  for (const [day, fix] of Object.entries(REWARD_FIXES[copy.id] || {})) {
    const reward = copy.rewards[Number(day) - 1];
    if (!reward || (reward.id !== fix.old && !reward.unlocks?.includes(fix.old))) continue;
    reward.id = fix.id;
    reward.kind = fix.kind;
    reward.icon = fix.icon;
    if (reward.unlocks) reward.unlocks = reward.unlocks.map(id => id === fix.old ? fix.id : id);
    for (const lang of ['ru', 'en']) {
      const strings = copy.strings?.[lang];
      if (!strings) continue;
      if (strings.days) strings.days[day] = fix[lang].note;
      if (strings.rewards) {
        delete strings.rewards[fix.old];
        strings.rewards[fix.id] = fix[lang].name;
      }
    }
  }
  return copy;
}

// Used to restore and date claims from the first published year, including
// winter packs that an older client might have written before stamps existed.
export function originalAdventRewards(monthId, decemberDays) {
  if (monthId === '2026-12') return decemberDays;
  if (!/^2027-(0[1-9]|1[01])$/.test(monthId || '')) return [];
  return correctedTemplate(TEMPLATES[Number(monthId.slice(5))]).rewards;
}

// Keep nine fixed cosmetic windows, three capsules and two stories. The other
// eleven windows offer an unowned, previously released seasonal cosmetic (or a
// capsule). The selection of fixed items turns each year; the finale stays put.
function rotateRewards(rewards, year) {
  const kept = new Set([25]);
  const choose = (kind, count) => {
    const options = rewards.filter(r => r.kind === kind && !kept.has(r.day));
    if (!options.length) return;
    const start = (year - 2027) % options.length;
    for (let i = 0; i < Math.min(count, options.length); i++) kept.add(options[(start + i) % options.length].day);
  };
  const finale = rewards[24];
  if (!(finale.kind === 'frame' || finale.id?.startsWith('frame_') || finale.unlocks?.some(id => id.startsWith('frame_')))) choose('frame', 1);
  choose('badge', 1);
  choose('title', 2);
  choose('ribbon', 4);
  for (const kind of ['frame', 'badge', 'title', 'ribbon', 'snow']) {
    if (kept.size >= 9) break;
    choose(kind, 1);
  }
  choose('trophy', 3);
  choose('lore', 2);
  if (kept.size !== 14) throw new Error('Invalid recurring Advent template');
  return rewards.map(reward => kept.has(reward.day)
    ? { ...reward, ...(reward.unlocks ? { unlocks: [...reward.unlocks] } : {}) }
    : { day: reward.day, kind: 'rotation', id: 'rotation', icon: '🧭', unlocks: [] });
}

export function createRecurringAdventMonth(monthId, decemberDays) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(monthId || '') || monthId < FIRST_RECURRING_MONTH) return null;
  const year = Number(monthId.slice(0, 4)), month = Number(monthId.slice(5, 7));
  const original = month === 12 ? {
    season: 'winter', label: 'Адвент', rewards: decemberDays,
    starDays: STAR_SCHEDULE_FIXES['2026-12'], strings: null, art: [],
  } : correctedTemplate(TEMPLATES[month]);
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    id: monthId, month: monthId, season: original.season, label: original.label,
    from: `${monthId}-01`, to: `${monthId}-${String(last).padStart(2, '0')}`,
    pack: null, art: original.art || [], strings: original.strings,
    starDays: original.starDays, recurring: true,
    rewards: rotateRewards(original.rewards, year),
  };
}
