// Offline fixture generator; this is never run by the production bot.
// Uses the same bundled game, legal input, reward dialogs and history as RAID.
// Each sample is a naturally finished run; unfinished/stuck games are discarded.
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { buildSync } from 'esbuild';

const root = new URL('../../', import.meta.url);
const source = buildSync({
  entryPoints: [fileURLToPath(new URL('../src/main.js', import.meta.url))],
  absWorkingDir: fileURLToPath(root), bundle: true, format: 'iife',
  target: 'es2020', charset: 'utf8', minifyWhitespace: true,
  minifySyntax: true, write: false,
}).outputFiles[0].text;
const publicApi = 'window.RAID=_RAID_PUBLIC_API,';
if (!source.includes(publicApi)) throw new Error('Could not expose simulation helpers');
const instrumented = source.replace(publicApi,
  '_RAID_PUBLIC_API._roster=getRunSpecialRoster,_RAID_PUBLIC_API._region=applyRaidRegion,' + publicApi);

function node() {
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
function browser(category) {
  const elements = new Map([
    ['mode-select', { value: category === 4 ? 'sprint' : category === 5 ? 'pretzel' : 'classic' }],
    ['difficulty-select', { value: String(category <= 3 ? category : 1) }],
    ['dmg-text', { textContent: '', title: '' }],
    ...['modal', 'modal-title', 'modal-body'].map(id => [id, node()]),
  ]);
  const storage = new Map(), timers = new Map();
  let now = 0, nextTimer = 1;
  const context = vm.createContext({
    window: { addEventListener() {}, removeEventListener() {} },
    document: {
      readyState: 'loading', addEventListener() {},
      getElementById: id => elements.get(id) || null,
      querySelector: selector => selector.startsWith('#') ? elements.get(selector.slice(1)) || null : null,
      querySelectorAll: () => [], createElement: node,
    },
    localStorage: {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, String(value)),
      removeItem: key => storage.delete(key),
    },
    setTimeout(fn, delay = 0) {
      const id = nextTimer++; timers.set(id, { fn, at: now + delay }); return id;
    },
    clearTimeout: id => timers.delete(id),
  });
  vm.runInContext(instrumented, context);
  return {
    raid: context.window.RAID, elements,
    advance(ms) {
      const end = now + ms;
      for (let n = 0; n < 10000; n++) {
        const due = [...timers].filter(([, timer]) => timer.at <= end)
          .sort((a, b) => a[1].at - b[1].at || a[0] - b[0]);
        if (!due.length) { now = end; return; }
        const [id, timer] = due[0]; timers.delete(id); now = timer.at; timer.fn();
      }
      throw new Error('Timer loop did not settle');
    },
  };
}
function rng(seed) {
  let value = seed >>> 0;
  return () => { value = (Math.imul(value, 1664525) + 1013904223) >>> 0; return value / 4294967296; };
}
const neighbors = Array.from({ length: 36 }, (_, i) =>
  Array.from({ length: 36 }, (_, j) => j).filter(j => j !== i
    && Math.abs(Math.floor(i / 6) - Math.floor(j / 6)) <= 1 && Math.abs(i % 6 - j % 6) <= 1));
function choosePath(raid, random, tired) {
  const s = raid.state, board = s.board;
  let best = null, bestValue = -Infinity;
  const samples = s.mode === 'pretzel' ? 300 : 140;
  for (let n = 0; n < samples; n++) {
    let cell = Math.floor(random() * 36);
    if (!raid.canChainSelect(cell, [])) continue;
    const path = [cell];
    for (let step = 0; step < 15; step++) {
      const choices = neighbors[path.at(-1)].filter(index => !path.includes(index) && raid.canChainSelect(index, path));
      if (!choices.length) break;
      cell = choices[Math.floor(random() * choices.length)]; path.push(cell);
      if (path.length < 3 || raid.effectiveChain(path).length < 3) continue;
      const cells = path.map(index => board[index]);
      const skulls = cells.filter(c => c.type === 'skull' && !c.skull?.phylactery);
      const swords = cells.filter(c => c.type === 'sword' || c.type === 'arrow');
      let value = path.length * 0.8 + random() * 0.4;
      if (s.mode === 'pretzel') value += raid.pretzelCrossings(path) * 6;
      if (skulls.length) value += skulls.length * 3 + (swords.length ? 3 : -3);
      if (cells[0].type === 'potion') value += s.hero.hp < s.hero.maxHp * 0.65 ? 5 : -2;
      if (cells[0].type === 'shield') value += s.hero.armor < s.hero.maxArmor * 0.5 ? 3 : -1;
      if (cells[0].type === 'coin') value += 2;
      // A tired, less careful player still makes legal moves; never change HP or score.
      if (tired) value = -path.length * 2 - skulls.length * 2 - swords.length * 2
        + (cells[0].type === 'potion' ? -4 : 0) + random();
      if (value > bestValue) { bestValue = value; best = path.slice(); }
    }
  }
  return best;
}
function settle(b) {
  for (let n = 0; n < 30; n++) {
    b.advance(5000);
    const s = b.raid.state, body = b.elements.get('modal-body');
    if (s.over || (!s.pendingModal && !s.resolving)) return;
    if (s.pendingModal === 'level') {
      const cards = body.querySelectorAll('.lv-card'), confirm = body.querySelectorAll('.lv-confirm')[0];
      if (cards.length < 2 || !confirm) throw new Error('Missing level choices');
      cards[0].click(); cards[1].click(); confirm.click();
    } else if (s.pendingModal === 'gold') {
      if (!b.raid.purchaseShopItem(0)) throw new Error('Missing shop choices');
    } else if (s.pendingModal === 'armor') {
      const cards = body.querySelectorAll('.lv-card');
      if (!cards.length) throw new Error('Missing armor choices');
      cards[0].click();
    } else if (s.pendingModal) throw new Error(`Unexpected dialog: ${s.pendingModal}`);
  }
  throw new Error('Game did not settle');
}
function playUntilFinished(b, random, tiredAt) {
  const r = b.raid;
  for (let i = 0; i < 400; i++) {
    settle(b);
    if (r.state.over) break;
    if (i < tiredAt && random() < 0.22) {
      const ready = r.state.skills.filter(id => (r.state.skillCooldowns[id] || 0) === 0
        && r.canActivateSkill(id) && id !== 'retune');
      if (ready.length) {
        r.activateSkill(ready[Math.floor(random() * ready.length)]); settle(b);
        if (r.state.over) break;
      }
    }
    const path = choosePath(r, random, i > tiredAt);
    if (!path) throw new Error('No sampled legal chain');
    for (const cell of path) r.tryExtendChain(cell);
    if (r.state.selected.length !== path.length) throw new Error('Chain was not accepted');
    r.resolveChain();
  }
  settle(b);
  if (!r.state.over) throw new Error('Run did not finish');
}

export function simulate({ seed, category, class_id, region }) {
  const b = browser(category), r = b.raid, random = rng(seed ^ Math.imul(category, 137));
  r.unlockClass(class_id); r.setSelectedClassId(class_id); r._region(region); r.newGame(seed);
  const tiredAt = 110 + Math.floor(random() * 80);
  playUntilFinished(b, random, tiredAt);
  const history = r.getLocalHistory(), last = history?.last;
  const record = last && history.records[last.type].find(row => row.id === last.id);
  if (!record || record.type !== category || record.score !== r.runScore()) throw new Error('Missing finished history');
  // Copy out of the VM to keep only the public record and actual run metadata.
  return JSON.parse(JSON.stringify({
    category, seed, region, class_id: record.classId, difficulty: record.difficulty,
    score: record.score, turn: record.turn, kills: record.kills, xp: record.xp,
    gold: record.gold, upgrade: record.upgrade, won: record.won,
    skills: record.skills, pretzel: record.pretzel, class_config: r.state.classConfig,
    special_roster: r._roster(),
  }));
}

// Test a real Beer replay without directly editing HP, scores, RNG or the board.
// `salt` changes only the simulated player's choices, never the game seed.
export function simulateBeerChallenge(row, salt = 1) {
  const { seed, category } = row;
  const b = browser(category), r = b.raid;
  const random = rng(seed ^ Math.imul(category, 137) ^ salt);
  r.startBeerChallengeFromEntry({ ...row, tg_id: -10000000001, history_id: 'run-test',
    display_name: 'Соперник', challengeable: true }, category);
  playUntilFinished(b, random, Infinity);
  return { score: r.runScore(), turn: r.state.turn, won: r.state.won };
}

const classes = ['adventurer', 'barbarian', 'mage', 'ranger', 'rogue', 'paladin', 'priest', 'raider', 'warrior', 'assassin'];
const regions = ['fire', 'air', 'earth', 'water'];
function candidate(category, index) {
  const hash = createHash('sha256').update(`raid-leaderboard-v1:${category}:${index}`).digest();
  return { category, seed: hash.readUInt32BE(0) || 1,
    class_id: classes[hash.readUInt32BE(4) % classes.length], region: regions[hash.readUInt32BE(8) % regions.length] };
}
function acceptable(row) {
  // Per-mode ranges avoid extremely short/weak runs; values are never fabricated.
  const minimum = [1500, 1350, 1250, 1100, 200, 40][row.category];
  const maximum = [4000, 3800, 3400, 3200, 1000, 250][row.category];
  return row.score >= minimum && row.score <= maximum && row.turn >= 25 && row.special_roster.length > 0;
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [categoryArg, countArg, output, option] = process.argv.slice(2);
  const category = Number(categoryArg), count = Number(countArg);
  if (!Number.isInteger(category) || category < 0 || category > 5 || !Number.isInteger(count) || count < 1 || !output) {
    throw new Error('Usage: node generate_leaderboard_runs.mjs CATEGORY COUNT OUTPUT [--accept-all]');
  }
  const rows = []; let attempts = 0, failed = 0;
  while (rows.length < count && attempts < count * 25) {
    const input = candidate(category, attempts++);
    try {
      const row = simulate(input);
      if (option === '--accept-all' || acceptable(row)) rows.push(row);
    } catch (error) {
      failed++; console.error(`discarded category=${category} seed=${input.seed}: ${error.message}`);
    }
    if (attempts % 25 === 0) { console.error(`category ${category}: ${rows.length}/${count} accepted (${attempts} attempts, ${failed} failed)`); global.gc?.(); }
  }
  if (rows.length !== count) throw new Error(`Only ${rows.length} finished samples after ${attempts} attempts`);
  writeFileSync(output, JSON.stringify(rows));
  console.error(`category ${category}: wrote ${rows.length} samples (${attempts} attempts, ${failed} failed)`);
}
