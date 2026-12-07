// Runs the shipped RAID script in a minimal, timer-controlled browser shell.
// Each context plays one Daily Contract with legal chains and reward choices;
// it never sets the board, health, resources, score, or gameplay RNG directly.
// The production image supplies the generated HTML and the monthly content.
if (!Object.hasOwn) Object.hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
if (!Array.prototype.at) Array.prototype.at = function (index) {
  const n = Math.trunc(index);
  return this[n < 0 ? this.length + n : n];
};

// The older Python `quickjs` package has a numeric Set/Map hashing bug: the
// first special on 2027-01-24 is Golden (type 3) but loses its countdown. A
// failed probe must stop the scheduler, never publish a different game result.
function simCheckNumericKeys() {
  let x = (2331995004 ^ Math.imul(1, 0x9e3779b1) ^ 0x51a7c3d1) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b) >>> 0;
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0;
  const hash = (x ^ (x >>> 16)) >>> 0, type = 1 + (hash % 32);
  return type === 3 && new Set([3, 10, 19, 28]).has(type)
    && new Map([[3, true], [10, true], [19, true], [28, true]]).get(type) === true;
}
if (!simCheckNumericKeys()) throw new Error('Unsupported JavaScript numeric key semantics');

function simNode() {
  let html = '';
  return {
    children: [], className: '', style: {}, dataset: {}, textContent: '',
    classList: { add() {}, remove() {}, toggle() {} },
    get innerHTML() { return html; },
    set innerHTML(value) { html = value; this.children = []; },
    appendChild(child) { this.children.push(child); return child; },
    setAttribute(name, value) { this[name] = String(value); },
    addEventListener(event, fn) { this['on' + event] = fn; },
    click() { this.onclick?.(); },
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; },
    querySelectorAll(selector) {
      const classes = (selector.match(/\.[\w-]+/g) || []).map(name => name.slice(1));
      const all = this.children.flatMap(child => [child, ...child.querySelectorAll('*')]);
      return all.filter(child => classes.every(name => child.className.split(' ').includes(name)));
    },
  };
}
const simElements = new Map([
  ['mode-select', { value: 'sprint' }], ['difficulty-select', { value: '1' }],
  ['dmg-text', { textContent: '', title: '' }],
  ...['modal', 'modal-title', 'modal-body'].map(id => [id, simNode()]),
]);
const simStorage = new Map(), simTimers = new Map();
let simTime = 0, simNextTimer = 1;
// Backfills play on their contract date, not the host's current date. The
// season/claim rules therefore match a real pilot playing that day, without
// altering the seed, legal actions, or simulated game result.
const RealDate = globalThis.Date;
let simEpoch = RealDate.parse('2026-12-01T12:00:00Z');
globalThis.Date = class extends RealDate {
  constructor(...args) { super(...(args.length ? args : [simEpoch + simTime])); }
  static now() { return simEpoch + simTime; }
};
// The game's animation and scheduling clocks must advance with its timers.
const performance = { now: () => simTime };
const location = { search: '', hostname: 'raid.test' };
class URLSearchParams { get() { return null; } }
const window = { location, addEventListener() {}, removeEventListener() {} };
const document = {
  readyState: 'loading', addEventListener() {},
  getElementById: id => simElements.get(id) || null,
  querySelector: selector => selector.startsWith('#') ? simElements.get(selector.slice(1)) || null : null,
  querySelectorAll: () => [], createElement: simNode,
};
const localStorage = {
  getItem: key => simStorage.get(key) ?? null,
  setItem: (key, value) => simStorage.set(key, String(value)),
  removeItem: key => simStorage.delete(key),
};
function setTimeout(fn, delay = 0) {
  const id = simNextTimer++;
  simTimers.set(id, { fn, at: simTime + delay });
  return id;
}
function clearTimeout(id) { simTimers.delete(id); }

/*__SHIPPED_RAID_SCRIPT__*/

const simBrowser = {
  raid: window.RAID,
  elements: simElements,
  advance(ms) {
    const end = simTime + ms;
    for (let n = 0; n < 10000; n++) {
      const due = [...simTimers].filter(([, timer]) => timer.at <= end)
        .sort((a, b) => a[1].at - b[1].at || a[0] - b[0]);
      if (!due.length) { simTime = end; return; }
      const [id, timer] = due[0]; simTimers.delete(id); simTime = timer.at; timer.fn();
    }
    throw new Error('Timer loop did not settle');
  },
};
function simRandom(seed) {
  let value = seed >>> 0;
  return () => { value = (Math.imul(value, 1664525) + 1013904223) >>> 0; return value / 4294967296; };
}
const simNeighbors = Array.from({ length: 36 }, (_, i) =>
  Array.from({ length: 36 }, (_, j) => j).filter(j => j !== i
    && Math.abs(Math.floor(i / 6) - Math.floor(j / 6)) <= 1 && Math.abs(i % 6 - j % 6) <= 1));

// Sample legal paths and choose based on enemy threat and needed resources.
// The independent random stream affects choices only, never the game seed.
function simChoosePath(raid, random, tired) {
  const state = raid.state, board = state.board;
  const { hp, maxHp, armor, maxArmor } = state.hero;
  let best = null, bestValue = -Infinity;
  for (let sample = 0; sample < 220; sample++) {
    let cell = Math.floor(random() * 36);
    if (!raid.canChainSelect(cell, [])) continue;
    const path = [cell];
    for (let step = 0; step < 15; step++) {
      const choices = simNeighbors[path.at(-1)].filter(index => !path.includes(index) && raid.canChainSelect(index, path));
      if (!choices.length) break;
      cell = choices[Math.floor(random() * choices.length)]; path.push(cell);
      if (path.length < 3 || raid.effectiveChain(path).length < 3) continue;
      const cells = raid.effectiveChain(path).map(index => board[index]);
      const skulls = cells.filter(c => c.type === 'skull' && !c.skull?.phylactery);
      const swords = cells.filter(c => (c.type === 'sword' || c.type === 'arrow') && !c.broken);
      const damage = raid.swordDamage(swords.length);
      let value = path.length * 0.5 + random() * 0.4;
      if (skulls.length) {
        for (const cell of skulls) {
          const skull = cell.skull, loss = Math.max(0, damage - (skull.def || 0));
          const killed = loss >= skull.hp;
          value += (killed ? 8 : Math.min(4, loss / Math.max(1, skull.hp) * 5)) + (skull.atk || 0) * (killed ? 1.5 : 0.1);
          if ((skull.special || skull.boss) && killed) value += 4;
          if (skull.type === 2) value -= damage * (hp < damage * 2 ? 6 : 1.5);
        }
      } else if (swords.length) value -= 2;
      const potions = cells.filter(c => c.type === 'potion' && !c.acid && !c.mana).length;
      const shields = cells.filter(c => c.type === 'shield').length;
      const coins = cells.filter(c => c.type === 'coin').length;
      value += potions * (hp < maxHp * 0.4 ? 6 : hp < maxHp * 0.7 ? 3 : 0.3);
      value += shields * (armor < maxArmor * 0.4 ? 3 : armor < maxArmor * 0.8 ? 2 : 0.3);
      value += coins * 1.2;
      if (tired) value = -path.length * 2 - skulls.length * 2 - swords.length * 2 + (potions ? -4 : 0) + random();
      if (value > bestValue) { bestValue = value; best = path.slice(); }
    }
  }
  return best;
}
function simSettle(browser) {
  for (let n = 0; n < 30; n++) {
    browser.advance(5000);
    const state = browser.raid.state, body = browser.elements.get('modal-body');
    if (state.over || (!state.pendingModal && !state.resolving)) return;
    if (state.pendingModal === 'level') {
      const cards = body.querySelectorAll('.lv-card'), confirm = body.querySelectorAll('.lv-confirm')[0];
      if (cards.length < 2 || !confirm) throw new Error('Missing level choices');
      cards[0].click(); cards[1].click(); confirm.click();
    } else if (state.pendingModal === 'gold') {
      if (!browser.raid.purchaseShopItem(0)) throw new Error('Missing shop choices');
    } else if (state.pendingModal === 'armor') {
      const cards = body.querySelectorAll('.lv-card');
      if (!cards.length) throw new Error('Missing armor choices');
      cards[0].click();
    } else if (state.pendingModal) throw new Error(`Unexpected dialog: ${state.pendingModal}`);
  }
  throw new Error('Game did not settle');
}
function simPlay(browser, random, tiredAt) {
  const raid = browser.raid;
  for (let move = 0; move < 400; move++) {
    simSettle(browser);
    if (raid.state.over) break;
    if (move < tiredAt && random() < 0.22) {
      const ready = raid.state.skills.filter(id => (raid.state.skillCooldowns[id] || 0) === 0
        && raid.canActivateSkill(id) && id !== 'retune');
      if (ready.length) {
        raid.activateSkill(ready[Math.floor(random() * ready.length)]); simSettle(browser);
        if (raid.state.over) break;
      }
    }
    const path = simChoosePath(raid, random, move > tiredAt);
    if (!path) throw new Error('No sampled legal chain');
    for (const cell of path) raid.tryExtendChain(cell);
    if (raid.state.selected.length !== path.length) throw new Error('Chain was not accepted');
    raid.resolveChain();
  }
  simSettle(browser);
  if (!raid.state.over) throw new Error('Run did not finish');
}

function simulateDaily(date, salt, packCache, legacyRule = null) {
  simEpoch = RealDate.parse(`${date}T12:00:00Z`);
  const raid = simBrowser.raid;
  simStorage.set('raid:adventPack:v4', JSON.stringify(packCache));
  raid._loadCachedAdventPacks();
  const contract = raid.getDailyContract(date);
  // Old clients receive their original contract on isolated days. The engine,
  // seed, mech and choices are unchanged; only the old snapshot is played.
  if (legacyRule) {
    contract.dayNum = legacyRule.day_num;
    contract.starChallenge = legacyRule.challenge;
    contract.star = Boolean(legacyRule.challenge);
    contract.targetTurn = contract.star ? 30 : 50;
    contract.goldTurn = contract.star ? 50 : 100;
  }
  const month = raid.getAdventMonthFor(date);
  const day = contract.dayNum && raid.getAdventDayConfig(contract.dayNum, month);
  const random = simRandom(contract.seed ^ Math.imul(salt + 1, 0x9e3779b9));
  raid.newGame(contract.seed, contract);
  if (raid.state.seed !== contract.seed || raid.state.classId !== contract.classId
      || raid.state.mode !== contract.mode || raid.state.difficulty !== contract.difficulty
      || raid.state.dailyContract?.region !== contract.region) {
    throw new Error('Game did not start the requested Daily Contract');
  }
  const tiredAt = 35 + Math.floor(random() * 100);
  simPlay(simBrowser, random, tiredAt);
  const state = raid.state, score = raid.runScore();
  const recorded = raid.readAdventState().dailyBest[date];
  if (!recorded || recorded.score !== score || recorded.turn !== state.turn || recorded.won !== !!state.won) {
    throw new Error('The game did not record its finished Daily Contract');
  }
  let rewards = [];
  if ((state.won || state.turn >= contract.targetTurn)
      && (day?.kind === 'rotation' || [...(day?.unlocks || []), ...(day?.bonusUnlocks || [])]
        .some(id => typeof id === 'string' && /^(badge|title)_/.test(id)))) {
    // Claim through the game's own completion and cosmetic validation rules.
    // The simulated pilot then chooses to wear any badge/title they received.
    const claimed = raid.claimAdventDay(contract.dayNum, month.id);
    if (!claimed.ok) throw new Error('Completed Daily Contract reward was not claimable');
    for (const id of claimed.newlyUnlocked) {
      const kind = id.startsWith('badge_') ? 'badge' : id.startsWith('title_') ? 'title' : '';
      if (kind && raid.equipCosmetic(kind, id) && raid.readCosmeticsState().equipped[kind] === id) rewards.push(id);
    }
  }
  return JSON.stringify({
    contract, rewards, score, turn: state.turn, kills: state.skullsKilled,
    won: !!state.won, xp: state.hero.xpLevelCum, gold: state.goldEarned, upgrade: state.upgradeEarned,
  });
}
