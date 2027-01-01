const { test: rawTest } = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM, VirtualConsole } = require('jsdom');
const root = require('node:path').resolve(__dirname, '..');
const BUILT_HTML = require('node:fs').readFileSync(require('node:path').join(root, 'lunapark-raid-magitech.html'), 'utf8');

const _shardMatch = String(process.env.RAID_SHARD || '').match(/^(\d+)\/(\d+)$/);
const _shardIndex = _shardMatch ? Number(_shardMatch[1]) - 1 : -1;
const _shardTotal = _shardMatch ? Number(_shardMatch[2]) : 0;
let _registeredTests = 0;
const test = _shardTotal > 1 && _shardIndex >= 0 && _shardIndex < _shardTotal
  ? (name, ...rest) => {
      const idx = _registeredTests++;
      if (idx % _shardTotal === _shardIndex) return rawTest(name, ...rest);
    }
  : rawTest;

async function until(predicate, timeout = 7000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw new Error('Condition not met before timeout');
}

// Use the GENERATED deliverable, including real CSS. Source-only DOM doubles
// cannot detect display:grid overriding the browser's built-in [hidden] rule.
async function openRaid({ saved = {}, start = true, setup, url = 'https://raid.test/', variant = 'magitech', dismissUpdates = true, dismissGuide = true, dismissStory = true } = {}) {
  const errors = [], console = new VirtualConsole();
  console.on('jsdomError', error => errors.push(error.message));
  const dom = new JSDOM(BUILT_HTML, {
    url, runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: console,
    beforeParse(window) {
      window.HTMLMediaElement.prototype.play = function () { return Promise.resolve(); };
      window.HTMLMediaElement.prototype.pause = function () {};
      for (const [key, value] of Object.entries(saved)) window.localStorage.setItem(key, value);
      if (setup) setup(window);
    },
  });
  await until(() => dom.window.document.querySelector('.picker-card-btn:not(.locked)'));
  // Existing gameplay scenarios explicitly acknowledge the read-only notice;
  // update-notice regressions opt out and exercise the real first-entry flow.
  if (dismissStory) dom.window.RAID?.suppressAutoStoryIntro?.();
  if (dismissUpdates && dom.window.document.querySelector('#updates-modal.show')) dom.window.document.querySelector('#updates-close').click();
  if (dismissStory && dom.window.document.querySelector('#story-intro-modal.show')) dom.window.document.querySelector('#story-intro-skip')?.click();
  const raid = dom.window.RAID;
  if (start) {
    dom.window.document.querySelector('.picker-card-btn:not(.locked)').click();
    raid.newGame(0);
    if (dismissGuide && dom.window.document.querySelector('#beginner-guide.show')) {
      dom.window.document.querySelector('#guide-close')?.click();
    }
    raid.state.board = Array.from({ length: 36 }, () => ({ type: 'sword' }));
  }
  return { dom, raid, errors };
}
function launchMagitechMech(doc, classId = 'adventurer', region = null) {
  doc.querySelector(`.picker-card-btn[data-class-id="${classId}"]`).click();
  doc.querySelector('.mech-go-button').click();
  if (doc.querySelector('#restart-modal.show')) return;
  if (region) doc.querySelector(`button[data-raid-region="${region}"]`).click();
  doc.querySelector('#region-emblem-launch').click();
}

for (const kind of ['gold', 'armor']) test(`built raid ${kind}: character/equipment summary really hides choices and never rerolls them`, async () => {
  const { dom, raid, errors } = await openRaid();
  const doc = dom.window.document;
  try {
    if (kind === 'gold') { raid.state.hero.gold = 100; raid.checkGoldBox(); }
    else { raid.state.upgradeBar = 100; raid.checkUpgradeBar(); }
    const grid = doc.querySelector(kind === 'gold' ? '.shop-grid' : '.lv-grid');
    const summary = doc.querySelector('#modal-body .character-summary');
    const toggle = doc.querySelector('.shop-summary-toggle');
    assert.ok(summary && toggle, 'both reward menus expose worn gear, not just generic bonuses');
    assert.equal(dom.window.getComputedStyle(summary).display, 'none');
    assert.notEqual(dom.window.getComputedStyle(grid).display, 'none');
    const before = JSON.stringify([raid.state.hero, raid.state.equipment, raid.state.rngSeeds, raid.state.menuCandidates]);
    toggle.click();
    assert.equal(toggle.getAttribute('aria-expanded'), 'true');
    assert.equal(dom.window.getComputedStyle(grid).display, 'none', 'hidden grid must not remain rendered/clickable');
    assert.notEqual(dom.window.getComputedStyle(summary).display, 'none');
    for (const item of raid.state.equipment) assert.ok(summary.textContent.includes(item.name));
    toggle.click();
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    assert.notEqual(dom.window.getComputedStyle(grid).display, 'none');
    assert.equal(dom.window.getComputedStyle(summary).display, 'none');
    assert.equal(JSON.stringify([raid.state.hero, raid.state.equipment, raid.state.rngSeeds, raid.state.menuCandidates]), before);
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

test('built raid shop/upgrade cards show item-local before/after and clicks change only the chosen gear', async () => {
  const { dom, raid, errors } = await openRaid();
  const doc = dom.window.document;
  try {
    const weapon = raid.state.equipment.find(item => item.slot === 'weapon');
    const shield = raid.state.equipment.find(item => item.slot === 'shield');
    raid.equipItem({ ...weapon, mods: { weaponDamage: 3 } });
    raid.equipItem({ ...shield, mods: { maxArmor: 1, weaponDamage: 5 } });
    assert.equal(raid.state.hero.weaponDamage, 8);
    raid.state.hero.gold = 100; raid.checkGoldBox();
    const index = raid.state.menuCandidates.findIndex(item => item.slot === 'weapon');
    assert.ok(index >= 0);
    const offer = raid.state.menuCandidates[index];
    const card = doc.querySelectorAll('button.shop-item')[index];
    assert.ok(card.querySelector('.item-before').textContent.includes(weapon.name));
    assert.match(card.querySelector('.item-before').textContent, /Урон оружия \+3/);
    assert.match(card.querySelector('.item-after').textContent, /Урон оружия \+4/);
    assert.match(card.querySelector('.item-change').textContent, /Урон оружия: 3 → 4 \(\+1\)/);
    assert.doesNotMatch(card.textContent, /8 → 12/);
    card.click();
    assert.equal(raid.state.hero.weaponDamage, 9, 'five on shield plus four on new weapon, not eight plus four');
    assert.equal(raid.state.equipment.find(item => item.slot === 'weapon').name, offer.name);
    const equipped = JSON.parse(JSON.stringify(raid.state.equipment));
    raid.state.upgradeBar = 100; raid.checkUpgradeBar();
    const upgrade = raid.state.menuCandidates[0];
    const old = equipped.find(item => item.slot === upgrade.slot);
    const upgradeCard = doc.querySelector('.lv-card');
    assert.ok(upgradeCard.querySelector('.lv-name').textContent.includes(old.name));
    assert.ok(upgradeCard.querySelector('.item-before').textContent.includes(raid.itemModsText(old)));
    const after = { ...old, mods: { ...old.mods, [upgrade.key]: (old.mods[upgrade.key] || 0) + upgrade.value } };
    assert.ok(upgradeCard.querySelector('.item-after').textContent.includes(raid.itemModsText(after)));
    upgradeCard.click();
    raid.state.equipment.forEach((item, n) => {
      assert.deepEqual(JSON.parse(JSON.stringify(item)), item.slot === upgrade.slot ? after : equipped[n]);
    });
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

test('built raid level choices remain editable and uncommitted until the enabled confirmation is clicked', async () => {
  const { dom, raid, errors } = await openRaid();
  const doc = dom.window.document;
  try {
    raid.state.hero.xp = 100; raid.checkLevelUp();
    const cards = [...doc.querySelectorAll('.lv-card')], confirm = doc.querySelector('.lv-confirm');
    assert.ok(confirm);
    assert.equal(confirm.textContent, 'Подтвердить');
    assert.equal(confirm.disabled, true);
    const snapshot = () => JSON.stringify([raid.state.hero, raid.state.skills, raid.state.skillLevels, raid.state.skillCooldowns, raid.state.rngSeeds]);
    const before = snapshot();
    confirm.click(); cards[0].click();
    assert.equal(confirm.disabled, true);
    cards[1].click();
    assert.equal(confirm.disabled, false);
    assert.equal(raid.state.pendingModal, 'level');
    assert.equal(snapshot(), before);
    assert.equal(cards[0].getAttribute('aria-pressed'), 'true');
    assert.equal(cards[1].getAttribute('aria-pressed'), 'true');
    assert.equal(cards[2].disabled, true);
    cards[0].click();
    assert.equal(confirm.disabled, true);
    assert.equal(cards[2].disabled, false);
    cards[2].click();
    assert.equal(snapshot(), before);
    assert.match(doc.querySelector('.lv-status').textContent, /2.*2/);
    confirm.click();
    assert.equal(raid.state.pendingModal, null);
    assert.deepEqual(Array.from(raid.state.skills), ['freeze']);
    assert.equal(raid.state.hero.stats.strength, 2);
    const after = snapshot();
    confirm.click(); cards[3].click();
    assert.equal(snapshot(), after);
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

test('built raid an unconfirmed two-pick level keeps resource arrivals and enemy continuation paused', async () => {
  const { dom, raid, errors } = await openRaid();
  const doc = dom.window.document, s = raid.state;
  try {
    s.forceCoins = 1; s.hero.hp = 10; s.hero.xp = 99; s.hero.xpLevelCum = 99;
    s.hero.gold = 99; s.goldEarned = 99;
    const skull = Object.assign(raid.makeSkull(false, false, 0), { hp: 1, maxHp: 1, def: 0, atk: 0, enteredTurn: -1 });
    s.board[0] = { type: 'skull', skull }; s.board[1] = { type: 'chain' };
    s.board[2] = { type: 'coin' }; s.board[3] = { type: 'chain' }; s.board[4] = { type: 'potion' };
    for (const slot of [0, 1, 2, 3, 4]) raid.tryExtendChain(slot);
    raid.resolveChain();
    await until(() => s.pendingModal === 'level');
    const cards = doc.querySelectorAll('.lv-card'); cards[0].click(); cards[1].click();
    await new Promise(resolve => setTimeout(resolve, 700));
    assert.equal(s.pendingModal, 'level');
    assert.deepEqual([s.turn, s.hero.xp, s.hero.gold, s.hero.hp, s.arrivals.length, s.resolving], [0, 1, 99, 10, 2, true]);
    const confirm = doc.querySelector('.lv-confirm'); confirm.click();
    await until(() => s.pendingModal === 'gold');
    assert.equal(s.hero.gold, 1);
    doc.querySelector('button.shop-item').click();
    await until(() => s.turn === 1 && !s.resolving);
    assert.deepEqual([s.pendingModal, s.arrivals.length, s.hero.xp, s.hero.gold], [null, 0, 1, 1]);
    confirm.click();
    assert.equal(s.turn, 1);
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

test('built raid a shop trade-off has red/green deltas, while upgrading the bought item has no losses', async () => {
  const { dom, raid, errors } = await openRaid();
  const doc = dom.window.document;
  try {
    const weapon = raid.state.equipment.find(item => item.slot === 'weapon');
    raid.equipItem({ ...weapon, mods: { weaponDamage: 2, baseDamage: 2 } });
    raid.state.hero.gold = 100; raid.checkGoldBox();
    const card = doc.querySelector('button.shop-item[data-slot="weapon"]');
    assert.match(card.querySelector('.item-change.better').textContent, /Урон оружия: 2 → 4 \(\+2\)/);
    assert.match(card.querySelector('.item-change.worse').textContent, /Базовый урон: 2 → 1 \(−1\)/);
    card.click();
    assert.deepEqual([raid.state.hero.weaponDamage, raid.baseDamage()], [4, 4]);
    raid.state.upgradeBar = 100; raid.checkUpgradeBar();
    const upgrade = doc.querySelector('.lv-card[data-slot="weapon"]');
    assert.equal(doc.querySelectorAll('.item-change.worse').length, 0);
    assert.match(upgrade.querySelector('.item-after').textContent, /Урон оружия \+5.*Базовый урон \+1/s);
    upgrade.click();
    assert.deepEqual([raid.state.hero.weaponDamage, raid.baseDamage()], [5, 4]);
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

const classIds = ['adventurer','ranger','raider','priest','barbarian','mage','rogue','paladin','warrior','assassin'];
function growClass(raid, id, level = 10) { raid.unlockClass(id); while (raid.classLevelOf(id) < level) raid.levelUpClass(id); }
function editClass(doc, raid, id) {
  raid.showClassPicker(); doc.querySelector(`.class-config-btn[data-class-id="${id}"]`).click();
  assert.equal(doc.querySelector('#class-editor').hidden, false);
}
function editField(doc, kind, value, slot) {
  const node = doc.querySelector(`#class-editor select[data-kind="${kind}"]` + (slot == null ? '' : `[data-slot="${slot}"]`));
  node.value = value; node.dispatchEvent(new doc.defaultView.Event('change', { bubbles: true })); return node;
}

test('built raid class editor previews locked/Adventurer classes without changing profile, state or RNG', async () => {
  const {dom,raid,errors}=await openRaid();const doc=dom.window.document;
  try {
    const before=JSON.stringify(raid.state), profile=JSON.stringify({...dom.window.localStorage});
    for(const id of ['mage','adventurer']) {
      editClass(doc,raid,id);
      assert.equal(doc.querySelector('#class-editor-save').hidden,true);
      assert.equal(doc.querySelector('#class-picker-main').hidden,true);
      assert.equal(dom.window.getComputedStyle(doc.querySelector('#class-picker-main')).display,'none');
      assert.ok([...doc.querySelectorAll('#class-editor select')].every(n=>n.disabled));
      doc.querySelector('#class-editor-back').click();
    }
    assert.equal(JSON.stringify(raid.state),before);assert.equal(JSON.stringify({...dom.window.localStorage}),profile);
    assert.deepEqual(errors,[]);
  }finally{dom.window.close()}
});

test('built raid cancel discards drafts, save persists only next-run setup and resume keeps the live run unchanged', async () => {
  const {dom,raid,errors}=await openRaid();const doc=dom.window.document;
  try {
    for(const id of classIds)growClass(raid,id);
    raid.setSelectedClassId('barbarian');raid.newGame(913);
    const before=JSON.stringify(raid.state), oldConfig=JSON.stringify(raid.getClassConfig('barbarian'));
    function draft(){
      editField(doc,'race','Faun');editField(doc,'perks','Tough',1);editField(doc,'flaws','Frail',1);editField(doc,'replacements','steal',1);
      assert.match(doc.querySelector('#class-replacement-count').textContent,/1 из 10/);
    }
    editClass(doc,raid,'barbarian');draft();doc.querySelector('#class-editor-back').click();
    assert.equal(JSON.stringify(raid.getClassConfig('barbarian')),oldConfig);
    editClass(doc,raid,'barbarian');draft();doc.querySelector('#class-editor-save').click();
    assert.equal(doc.querySelector('#class-editor').hidden,true);
    assert.equal(JSON.stringify(raid.state),before);
    assert.equal(raid.getClassConfig('barbarian').race,'Faun');
    const saved=JSON.parse(dom.window.localStorage.getItem('raid:magitech:classConfigs'));
    assert.equal(saved.version,1);assert.equal(saved.classes.barbarian.perks[1],'Tough');
    doc.querySelector('#picker-resume').click();
    assert.equal(doc.querySelector('#class-picker').classList.contains('show'),false);
    assert.equal(JSON.stringify(raid.state),before);
    raid.newGame(913);
    assert.equal(raid.clsRace(),'Faun');assert.equal(raid.hasPerk('Tough'),true);
    assert.ok(raid.classSkillPool().includes('steal'));assert.ok(!raid.classSkillPool().includes('repair'));
    assert.deepEqual(errors,[]);
  }finally{dom.window.close()}
});

test('built raid editor enforces replacement budget, fixed first skill, class milestone and paired traits in native controls', async () => {
  const {dom,raid,errors}=await openRaid();const doc=dom.window.document;
  try {
    growClass(raid,'barbarian',2);raid.unlockClass('mage');editClass(doc,raid,'barbarian');
    const field=(kind,slot)=>doc.querySelector(`select[data-kind="${kind}"][data-slot="${slot}"]`);
    assert.equal(doc.querySelector('select[data-kind="race"]').disabled,true);
    assert.equal(field('perks',1).disabled,true);assert.equal(field('replacements',0).disabled,true);
    editField(doc,'replacements','steal',1);editField(doc,'replacements','freeze',2);
    const third=field('replacements',3);
    assert.equal([...third.options].find(n=>n.value==='heal').disabled,true);
    editField(doc,'replacements','',1);
    assert.equal([...third.options].find(n=>n.value==='heal').disabled,false);
    doc.querySelector('#class-editor-save').click();
    growClass(raid,'barbarian',3);editClass(doc,raid,'barbarian');
    assert.equal(field('perks',1).disabled,false);assert.equal(field('perks',2).disabled,true);
    assert.equal([...field('perks',1).options].find(n=>n.value==='Strong').disabled,true);
    editField(doc,'perks','Gifted',1);assert.equal(doc.querySelector('#class-editor-save').disabled,true);
    assert.match(doc.querySelector('#class-editor-status').textContent,/изъян/);
    editField(doc,'flaws','Frail',1);assert.equal(doc.querySelector('#class-editor-save').disabled,false);
    doc.querySelector('#class-editor-save').click();
    assert.equal(raid.getClassConfig('barbarian').perks[1],'Gifted');assert.deepEqual(errors,[]);
  }finally{dom.window.close()}
});

test('built raid reset is only a draft; old select/save handlers and detached picker cards cannot change a restarted run', async () => {
  const {dom,raid,errors}=await openRaid();const doc=dom.window.document;
  try {
    for(const id of classIds)growClass(raid,id);
    editClass(doc,raid,'barbarian');editField(doc,'race','Faun');doc.querySelector('#class-editor-save').click();
    editClass(doc,raid,'barbarian');doc.querySelector('#class-editor-reset').click();
    assert.equal(doc.querySelector('select[data-kind="race"]').value,'Orc');
    assert.equal(raid.getClassConfig('barbarian').race,'Faun');doc.querySelector('#class-editor-back').click();
    const oldCard=doc.querySelector('.picker-card-btn[data-class-id="mage"]');
    editClass(doc,raid,'barbarian');const oldSelect=doc.querySelector('select[data-kind="race"]'), oldSave=doc.querySelector('#class-editor-save').onclick;
    raid.newGame(71);const before=JSON.stringify(raid.state), profile=dom.window.localStorage.getItem('raid:magitech:classConfigs');
    oldSelect.value='Human';oldSelect.dispatchEvent(new dom.window.Event('change'));oldSave();
    assert.equal(JSON.stringify(raid.state),before);assert.equal(dom.window.localStorage.getItem('raid:magitech:classConfigs'),profile);
    raid.showClassPicker();oldCard.click();
    assert.equal(JSON.stringify(raid.state),before,'detached start button must be stale after reopening the picker');
    assert.deepEqual(errors,[]);
  }finally{dom.window.close()}
});

test('built raid editor reports a blocked local store without pretending that a configuration was saved', async () => {
  const {dom,raid,errors}=await openRaid();const doc=dom.window.document;
  try {
    for(const id of classIds)growClass(raid,id);
    editClass(doc,raid,'barbarian');editField(doc,'race','Faun');
    const original=dom.window.Storage.prototype.setItem;
    dom.window.Storage.prototype.setItem=function(key,value){if(key==='raid:magitech:classConfigs')throw new Error('quota');return original.call(this,key,value)};
    doc.querySelector('#class-editor-save').click();
    assert.match(doc.querySelector('#class-editor-status').textContent,/Не удалось сохранить/);
    assert.equal(doc.querySelector('#class-editor').hidden,false);assert.equal(raid.getClassConfig('barbarian').race,'Orc');
    dom.window.Storage.prototype.setItem=original;doc.querySelector('#class-editor-save').click();
    assert.equal(raid.getClassConfig('barbarian').race,'Faun');assert.deepEqual(errors,[]);
  }finally{dom.window.close()}
});

test('built raid I1 non-exempt scroll is attached and purchased through real DOM without occupying a slot', async () => {
  const {dom,raid,errors}=await openRaid(); const doc=dom.window.document;
  try {
    raid.newGame(10); raid.state.board=Array.from({length:36},()=>({type:'sword'}));
    raid.state.hero.gold=100; raid.checkGoldBox();
    const index=raid.state.menuCandidates.findIndex(item=>item.scroll);
    assert.equal(index,0); assert.equal(raid.state.menuCandidates[index].scroll.id,'trap');
    const card=doc.querySelectorAll('button.shop-item')[index];
    assert.match(card.querySelector('.shop-scroll').textContent,/Ловушка.*разово при покупке/);
    assert.equal(doc.querySelector('.shop-compatibility'),null);
    const before=JSON.stringify([raid.state.skills,raid.state.skillCooldowns,raid.state.skillLevels]);
    card.click(); assert.equal(raid.state.oneHealthSkulls,1);
    assert.equal(JSON.stringify([raid.state.skills,raid.state.skillCooldowns,raid.state.skillLevels]),before);
    assert.equal(raid.state.pendingModal,null); assert.equal(raid.state.turn,0);
    const after=JSON.stringify(raid.state); card.click(); assert.equal(JSON.stringify(raid.state),after);
    assert.deepEqual(errors,[]);
  } finally { dom.window.close(); }
});

test('built raid I1 non-exempt Enchant opens the nested item upgrade and releases its continuation once', async () => {
  const {dom,raid,errors}=await openRaid(); const doc=dom.window.document;
  try {
    raid.newGame(25); raid.state.board=Array.from({length:36},()=>({type:'sword'}));
    raid.state.hero.gold=100; raid.checkGoldBox();
    const index=raid.state.menuCandidates.findIndex(item=>item.scroll?.id==='enchant');
    assert.ok(index>=0); doc.querySelectorAll('button.shop-item')[index].click();
    assert.equal(raid.state.pendingModal,'armor'); assert.equal(doc.querySelectorAll('.lv-card').length,4);
    doc.querySelector('.lv-card').click(); await until(()=>!raid.state.resolving);
    assert.equal(raid.state.pendingModal,null); assert.equal(raid.state.turn,0);
    assert.equal(raid.state.skills.length,0); assert.deepEqual(errors,[]);
  } finally { dom.window.close(); }
});

test('built raid I1 pointer selection persists label geometry across restart; fresh document resets its history', async () => {
  const {dom,raid,errors}=await openRaid(); const doc=dom.window.document;
  try {
    raid.state.leech=1; raid.state.hero.weaponDamage=10;
    doc.querySelector('.cell[data-idx="0"]').dispatchEvent(new dom.window.MouseEvent('pointerdown',{bubbles:true,cancelable:true}));
    assert.equal(raid.state.scrollLeechLabel.number,10); assert.equal(raid.classicScrollWord(12),1);
    raid.tryExtendChain(1); assert.equal(raid.state.scrollLeechLabel.number,20);
    assert.equal(raid.classicScrollWord(19),0);
    dom.window.dispatchEvent(new dom.window.MouseEvent('pointercancel'));
    assert.equal(raid.state.selected.length,0); await until(()=>raid.classicScrollWord(12)===0);
    raid.newGame(10); assert.equal(raid.state.scrollLeechLabel.number,20); assert.equal(raid.classicScrollWord(13),8);
    const fresh=await openRaid();
    try { assert.equal(fresh.raid.classicScrollWord(13),0); assert.equal(fresh.raid.classicScrollWord(17),0); assert.deepEqual(fresh.errors,[]); }
    finally { fresh.dom.window.close(); }
    assert.deepEqual(errors,[]);
  } finally { dom.window.close(); }
});


async function reloadRaid(previous) {
  previous.dom.window.dispatchEvent(new previous.dom.window.Event('pagehide'));
  const storage = previous.dom.window.localStorage;
  const saved = Object.fromEntries(Array.from({ length: storage.length }, (_, index) => {
    const key = storage.key(index); return [key, storage.getItem(key)];
  }));
  assert.deepEqual(previous.errors, []);
  previous.dom.window.close();
  return openRaid({ saved, start: false });
}

test('built raid saves: startup offers an explicit continuation before class cards and never overwrites it', async () => {
  let b = await openRaid();
  try {
    b.raid.state.hero.hp = 13; b.raid.state.poison = 2; assert.equal(b.raid.saveRun(), true);
    b = await reloadRaid(b);
    const { dom, raid } = b, doc = dom.window.document;
    const raw = dom.window.localStorage.getItem('raid:magitech:activeRun');
    assert.equal(raid.state, null);
    const resume = doc.querySelector('#picker-resume');
    assert.equal(resume.hidden, false); assert.match(resume.textContent, /Ход 0/i);
    assert.ok(resume.compareDocumentPosition(doc.querySelector('#picker-grid')) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING);
    doc.querySelector('#mode-select').value = 'sprint'; doc.querySelector('#difficulty-select').value = '3';
    assert.equal(dom.window.localStorage.getItem('raid:magitech:activeRun'), raw);
    resume.click();
    assert.equal(raid.state.hero.hp, 13); assert.equal(raid.state.poison, 2);
    assert.equal(raid.state.mode, 'classic'); assert.equal(raid.state.difficulty, 1);
    assert.equal(doc.querySelector('#class-picker').classList.contains('show'), false);
    assert.ok(Object.isFrozen(raid.state.classConfig)); assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('built raid saves: reload preserves the exact level draft, remaining rewards, shop and one enemy turn', async () => {
  let b = await openRaid();
  try {
    let { raid } = b; let doc = b.dom.window.document, s = raid.state;
    s.forceCoins = 1; s.hero.hp = 10; s.hero.xp = 99; s.hero.xpLevelCum = 99;
    s.hero.gold = 99; s.goldEarned = 99;
    s.board[0] = { type: 'skull', skull: Object.assign(raid.makeSkull(false), { hp: 1, atk: 0 }) };
    s.board[1] = { type: 'chain' }; s.board[2] = { type: 'coin' };
    s.board[3] = { type: 'chain' }; s.board[4] = { type: 'potion' };
    [0, 1, 2, 3, 4].forEach(index => raid.tryExtendChain(index)); raid.resolveChain();
    await until(() => s.pendingModal === 'level');
    const cards = doc.querySelectorAll('.lv-card'); cards[1].click(); cards[0].click();
    const menu = JSON.parse(JSON.stringify(s.menuCandidates)), rng = JSON.stringify(s.rngSeeds);
    b = await reloadRaid(b); raid = b.raid; doc = b.dom.window.document;
    doc.querySelector('#picker-resume').click(); s = raid.state;
    assert.equal(s.pendingModal, 'level'); assert.equal(s.arrivals.length, 2);
    assert.deepEqual(JSON.parse(JSON.stringify(s.menuCandidates)), menu); assert.equal(JSON.stringify(s.rngSeeds), rng);
    assert.deepEqual(Array.from(s.levelDraft), [1, 0]);
    assert.equal(doc.querySelectorAll('.lv-card[aria-pressed="true"]').length, 2);
    assert.equal(doc.querySelector('.lv-confirm').disabled, false); assert.equal(s.turn, 0);
    doc.querySelector('.lv-confirm').click();
    await until(() => s.pendingModal === 'gold');
    const shop = JSON.parse(JSON.stringify(s.menuCandidates)), shopRng = JSON.stringify(s.rngSeeds);
    b = await reloadRaid(b); raid = b.raid; doc = b.dom.window.document;
    doc.querySelector('#picker-resume').click(); s = raid.state;
    assert.equal(s.pendingModal, 'gold'); assert.deepEqual(JSON.parse(JSON.stringify(s.menuCandidates)), shop);
    assert.equal(JSON.stringify(s.rngSeeds), shopRng);
    const pick = s.menuCandidates.findIndex(item => !item.scroll);
    doc.querySelectorAll('button.shop-item')[pick].click(); await until(() => !s.resolving);
    assert.equal(s.turn, 1); assert.equal(s.hero.xp, 1); assert.equal(s.hero.gold, 1);
    assert.equal(s.arrivals.length, 0); assert.equal(s.pendingModal, null); assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('built raid saves: replacement requires confirmation, Escape cancels, and keyboard focus stays inside the dialog', async () => {
  let b = await openRaid();
  try {
    const { raid, dom } = b, doc = dom.window.document;
    raid.state.hero.hp = 13; raid.saveRun();
    const before = JSON.stringify(JSON.parse(dom.window.localStorage.getItem('raid:magitech:activeRun')).state);
    doc.querySelector('#menu-btn').click();
    doc.querySelector('#menu-restart').click();
    assert.ok(doc.querySelector('#restart-modal').classList.contains('show'));
    assert.equal(doc.activeElement.id, 'restart-cancel');
    doc.querySelector('#restart-confirm').focus();
    doc.activeElement.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    assert.equal(doc.activeElement.id, 'restart-cancel');
    doc.activeElement.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    assert.equal(doc.querySelector('#restart-modal').classList.contains('show'), false);
    assert.equal(raid.state.hero.hp, 13);
    assert.equal(JSON.stringify(JSON.parse(dom.window.localStorage.getItem('raid:magitech:activeRun')).state), before);
    raid.unlockClass('mage'); raid.showClassPicker();
    launchMagitechMech(doc, 'mage');
    assert.equal(raid.getSelectedClassId(), 'adventurer'); assert.equal(raid.state.classId, 'adventurer');
    doc.querySelector('#restart-confirm').click();
    assert.equal(raid.state.classId, 'mage'); assert.equal(raid.state.turn, 0);
    assert.equal(doc.querySelector('#restart-modal').classList.contains('show'), false);
    assert.equal(raid.savedRunInfo().classId, 'mage'); assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('built raid saves: choosing a new class on a fresh page cannot silently discard its stored run', async () => {
  let b = await openRaid();
  try {
    b.raid.state.hero.hp = 13; b.raid.saveRun(); b = await reloadRaid(b);
    const doc = b.dom.window.document, raw = b.dom.window.localStorage.getItem('raid:magitech:activeRun');
    launchMagitechMech(doc);
    assert.equal(b.raid.state, null); assert.ok(doc.querySelector('#restart-modal').classList.contains('show'));
    doc.querySelector('#restart-cancel').click();
    assert.equal(b.dom.window.localStorage.getItem('raid:magitech:activeRun'), raw);
    doc.querySelector('#picker-resume').click(); assert.equal(b.raid.state.hero.hp, 13);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('built raid saves: quota errors are visible while the game remains playable, and retry clears the warning', async () => {
  const b = await openRaid({ setup(window) {
    window.blockRunSave = true;
    const original = window.Storage.prototype.setItem;
    window.Storage.prototype.setItem = function(key, value) {
      if (key === 'raid:magitech:activeRun' && window.blockRunSave) throw new window.DOMException('Quota exceeded', 'QuotaExceededError');
      return original.call(this, key, value);
    };
  } });
  try {
    const doc = b.dom.window.document;
    assert.ok(b.raid.state); assert.equal(b.raid.saveStatus.state, 'unavailable');
    assert.equal(doc.querySelector('#save-status').hidden, false);
    assert.match(doc.querySelector('#save-status').textContent, /Не удалось сохранить/);
    b.dom.window.blockRunSave = false; assert.equal(b.raid.saveRun(), true);
    assert.equal(doc.querySelector('#save-status').hidden, true); assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('built raid saves: damaged storage is reported, not resumed; a new run can replace it', async () => {
  const b = await openRaid({ start: false, saved: { 'raid:magitech:activeRun': '{bad' } });
  try {
    const doc = b.dom.window.document;
    assert.equal(b.raid.state, null); assert.equal(doc.querySelector('#picker-resume').hidden, true);
    assert.match(doc.querySelector('#picker-save-status').textContent, /повреждено|несовместимой/);
    launchMagitechMech(doc);
    assert.ok(b.raid.state); assert.equal(b.raid.saveStatus.state, 'saved'); assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('built raid saves: restoring invalidates detached choices and the earlier close/gameover callbacks', async () => {
  const b = await openRaid(), { raid, dom } = b, doc = dom.window.document;
  try {
    raid.state.hero.xp = 100; raid.checkLevelUp();
    const oldCards = [...doc.querySelectorAll('.lv-card')], oldConfirm = doc.querySelector('.lv-confirm');
    oldCards[0].click(); oldCards[1].click();
    assert.equal(raid.resumeSavedRun(), true);
    const state = raid.state, hero = JSON.stringify(state.hero), rng = JSON.stringify(state.rngSeeds);
    oldConfirm.click(); oldCards[0].click();
    assert.equal(raid.state, state); assert.equal(state.pendingModal, 'level');
    assert.equal(JSON.stringify(state.hero), hero); assert.equal(JSON.stringify(state.rngSeeds), rng);
    doc.querySelector('.lv-confirm').click(); await until(() => !state.pendingModal);
    assert.equal(raid.saveStatus.state, 'saved'); assert.deepEqual(b.errors, []);
  } finally { dom.window.close(); }
});

function raidStorageSnapshot(dom) {
  const storage = dom.window.localStorage;
  return Object.fromEntries(Array.from({ length: storage.length }, (_, i) => { const key = storage.key(i); return [key, storage.getItem(key)]; }));
}
function endBuiltRaid(raid) {
  raid.state.board = Array.from({ length: 36 }, () => ({ type: 'sword' }));
  raid.state.hero.hp = 1; raid.state.poison = 2; raid.state.regen = 0; raid.state.lastStand = 0; raid.state.nextTurnFlags = {};
  raid.endEnemyTurn();
  assert.equal(raid.state.over, true);
}

test('built raid history: startup reader, six categories and keyboard return do not create or change a run', async () => {
  const b = await openRaid({ start: false }), doc = b.dom.window.document;
  try {
    const before = raidStorageSnapshot(b.dom), opener = doc.querySelector('#picker-history');
    assert.equal(doc.querySelector('#history-modal').hidden, true);
    opener.focus(); opener.click();
    assert.equal(b.raid.state, null); assert.equal(doc.querySelector('#history-modal').hidden, false);
    assert.equal(doc.activeElement, doc.querySelector('#history-title'));
    assert.equal(doc.querySelectorAll('#history-type option').length, 6);
    assert.match(doc.querySelector('#history-body').textContent, /пока нет рекордов/);
    doc.querySelector('#history-section').value = 'classes'; doc.querySelector('#history-section').dispatchEvent(new b.dom.window.Event('change'));
    assert.equal(doc.querySelectorAll('#history-body [data-class-id]').length, 10);
    assert.equal(b.dom.window.getComputedStyle(doc.querySelector('#history-type').parentElement).display, 'none');
    assert.match(doc.querySelector('#history-body').textContent, /Авантюрист/);
    doc.querySelector('#history-title').dispatchEvent(new b.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(doc.querySelector('#history-modal').hidden, true); assert.equal(doc.activeElement, opener);
    assert.deepEqual(raidStorageSnapshot(b.dom), before); assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('built raid history: real terminal path records, highlights and persists one result with independent class statistics', async () => {
  let b = await openRaid();
  try {
    let { raid, dom } = b, doc = dom.window.document;
    raid.state.hero.xpLevelCum = 103; raid.state.goldEarned = 57; raid.state.upgradeEarned = 29;
    raid.state.skills = ['freeze']; raid.state.skillLevels.freeze = 2; raid.state.skullsKilled = 7;
    const levels = dom.window.localStorage.getItem('raid:magitech:classLevels'); endBuiltRaid(raid);
    await until(() => raid.state.pendingModal === 'gameover');
    assert.match(doc.querySelector('#run-history-status').textContent, /записан/);
    const open = [...doc.querySelectorAll('#modal-body button')].find(button => button.textContent === 'Рекорды и статистика');
    open.focus(); open.click();
    assert.equal(doc.querySelectorAll('.history-record.latest').length, 1);
    assert.match(doc.querySelector('.history-record.latest').textContent, /390/);
    assert.match(doc.querySelector('.history-record.latest').textContent, /Авантюрист/);
    doc.querySelector('#history-section').value = 'classes'; doc.querySelector('#history-section').dispatchEvent(new dom.window.Event('change'));
    assert.match(doc.querySelector('[data-class-id="adventurer"].history-record').textContent, /1.*7.*390/s);
    assert.equal(dom.window.localStorage.getItem('raid:magitech:classLevels'), levels);
    doc.querySelector('#history-close').click(); assert.equal(doc.activeElement, open);
    const original = dom.window.localStorage.getItem('raid:magitech:history');
    b = await reloadRaid(b); ({ raid, dom } = b); doc = dom.window.document;
    assert.equal(raid.state, null); assert.equal(doc.querySelector('#picker-resume').hidden, true);
    assert.equal(dom.window.localStorage.getItem('raid:magitech:history'), original);
    doc.querySelector('#picker-history').click(); assert.equal(doc.querySelectorAll('.history-record.latest').length, 1);
    assert.equal(raid.getLocalHistory().classes.adventurer.games, 1); assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('built raid history: menu view is read-only and cannot bypass a pending reversible level reward', async () => {
  const b = await openRaid(), { raid, dom } = b, doc = dom.window.document;
  try {
    const before = JSON.stringify(raid.state);
    doc.querySelector('#menu-btn').click(); doc.querySelector('#menu-history').click();
    assert.equal(doc.querySelector('#history-modal').hidden, false); assert.equal(JSON.stringify(raid.state), before);
    doc.querySelector('#history-close').click(); doc.querySelector('#menu-resume').click();
    raid.state.hero.xp = 100; raid.checkLevelUp(); doc.querySelector('.lv-card').click();
    const reward = JSON.stringify([raid.state.hero, raid.state.levelDraft, raid.state.menuCandidates, raid.state.rngSeeds]);
    doc.querySelector('#menu-btn').click(); doc.querySelector('#menu-history').click();
    assert.equal(doc.querySelector('#history-modal').hidden, true); assert.equal(raid.state.pendingModal, 'level');
    assert.equal(JSON.stringify([raid.state.hero, raid.state.levelDraft, raid.state.menuCandidates, raid.state.rngSeeds]), reward);
    assert.equal(dom.window.localStorage.getItem('raid:magitech:history'), null); assert.deepEqual(b.errors, []);
  } finally { dom.window.close(); }
});

test('built raid history: a released v1 Pretzel save resumes with original score and explicit missing old crossing statistics', async () => {
  let b = await openRaid();
  try {
    let { raid, dom } = b;
    dom.window.document.querySelector('#mode-select').value = 'pretzel'; raid.newGame(913);
    raid.state.pretzelScore = 19; raid.saveRun();
    const pretzelKey = 'raid:magitech:activeRun:pretzel';
    const saved = raidStorageSnapshot(dom), data = JSON.parse(saved[pretzelKey]);
    delete data.state.historyId; delete data.state.pretzelStats; saved[pretzelKey] = JSON.stringify(data);
    const expected = JSON.stringify([data.state.board, data.rng, data.state.classConfig]);
    dom.window.close(); b = await openRaid({ saved, start: false }); ({ raid, dom } = b);
    const doc = dom.window.document; doc.querySelector('.picker-resume-btn[data-resume-mode="pretzel"]').click();
    assert.equal(raid.runScore(), 19); assert.equal(raid.state.pretzelStats, null);
    assert.match(raid.state.historyId, /^v1-/); assert.equal(JSON.stringify([raid.state.board, raid.state.rngSeeds, raid.state.classConfig]), expected);
    endBuiltRaid(raid); await until(() => raid.state.pendingModal === 'gameover');
    [...doc.querySelectorAll('#modal-body button')].find(button => button.textContent === 'Рекорды и статистика').click();
    doc.querySelector('#history-type').value = '5'; doc.querySelector('#history-type').dispatchEvent(new dom.window.Event('change'));
    assert.match(doc.querySelector('.history-record').textContent, /19/);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('built raid history: quota is visible, leaves a terminal receipt, and retry/reload commits the profile once', async () => {
  let b = await openRaid({ setup(window) {
    window.blockHistory = true;
    const original = window.Storage.prototype.setItem;
    window.Storage.prototype.setItem = function(key, value) { if (key === 'raid:magitech:history' && window.blockHistory) throw new window.DOMException('quota', 'QuotaExceededError'); return original.call(this, key, value); };
  } });
  try {
    let { dom, raid } = b, doc = dom.window.document;
    endBuiltRaid(raid); await until(() => raid.state.pendingModal === 'gameover');
    assert.equal(raid.savedRunInfo(), null); assert.equal(dom.window.localStorage.getItem('raid:magitech:history'), null);
    assert.equal(JSON.parse(dom.window.localStorage.getItem('raid:magitech:activeRun')).status, 'finished');
    assert.match(doc.querySelector('#run-history-status').textContent, /пока не записан/);
    [...doc.querySelectorAll('#modal-body button')].find(button => button.textContent === 'Рекорды и статистика').click();
    assert.equal(doc.querySelector('#history-retry').hidden, false); doc.querySelector('#history-retry').click();
    assert.match(doc.querySelector('#history-status').textContent, /пока не записан/);
    doc.querySelector('#history-close').click();
    [...doc.querySelectorAll('#modal-body button')].find(btn => /Ещё раз|Новый забег/.test(btn.textContent)).click();
    assert.equal(doc.querySelector('#restart-modal').classList.contains('show'), true); assert.match(doc.querySelector('#restart-confirm-text').textContent, /резервную запись/);
    doc.querySelector('#restart-cancel').click();
    b = await reloadRaid(b); ({ dom, raid } = b); doc = dom.window.document;
    assert.equal(raid.state, null); assert.equal(raid.getLocalHistory().classes.adventurer.games, 1);
    assert.equal(doc.querySelector('#history-retry').hidden, true);
    const raw = dom.window.localStorage.getItem('raid:magitech:history');
    doc.querySelector('#picker-history').click(); doc.querySelector('#history-retry').click();
    assert.equal(dom.window.localStorage.getItem('raid:magitech:history'), raw); assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('built raid history: corrupt external data is not executed, shown as a valid empty profile or overwritten', async () => {
  const raw = '{"format":"lunapark-raid-magitech-history","version":2,"records":"<img src=x onerror=alert(1)>"}';
  const b = await openRaid({ start: false, saved: { 'raid:magitech:history': raw } }), doc = b.dom.window.document;
  try {
    assert.equal(doc.querySelector('#picker-history-status').hidden, false); assert.match(doc.querySelector('#picker-history-status').textContent, /повреждена|несовместима/);
    doc.querySelector('#picker-history').click();
    assert.match(doc.querySelector('#history-status').textContent, /не перезаписана/); assert.equal(doc.querySelector('#history-body').textContent, '');
    assert.equal(doc.querySelector('#history-modal img'), null); assert.equal(b.dom.window.localStorage.getItem('raid:magitech:history'), raw);
    assert.equal(b.raid.state, null); assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('built raid history: a finished tab keeps stale ownership guards when a new active slot arrives before its delayed modal', async () => {
  const b = await openRaid(), { dom, raid } = b, doc = dom.window.document;
  try {
    const peer = JSON.parse(dom.window.localStorage.getItem('raid:magitech:activeRun')); peer.state.historyId = 'run-peer-session'; peer.revision++;
    const active = JSON.stringify(peer); endBuiltRaid(raid);
    const terminal = dom.window.localStorage.getItem('raid:magitech:activeRun'), history = dom.window.localStorage.getItem('raid:magitech:history');
    dom.window.localStorage.setItem('raid:magitech:activeRun', active);
    dom.window.dispatchEvent(new dom.window.StorageEvent('storage', { key: 'raid:magitech:activeRun', oldValue: terminal, newValue: active, storageArea: dom.window.localStorage }));
    assert.equal(raid.saveStatus.state, 'conflict'); assert.equal(raid.saveRun(), false);
    await until(() => raid.state.pendingModal === 'gameover'); await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(dom.window.localStorage.getItem('raid:magitech:activeRun'), active);
    assert.equal(dom.window.localStorage.getItem('raid:magitech:history'), history); assert.equal(doc.querySelector('#picker-resume').hidden, true);
    assert.deepEqual(b.errors, []);
  } finally { dom.window.close(); }
});

// Local achievements use the built HTML, its actual buttons, storage and menus.
function builtBroken(raid, count = 3) {
  raid.state.board = Array.from({ length: 36 }, (_, slot) => ({ type: 'sword', ...(slot < count ? { broken: true } : {}) }));
  raid.state.forceCoins = 1; raid.collectIndices(Array.from({ length: count }, (_, slot) => slot)); raid.saveRun();
}
function builtAchievementFilter(b, filter) {
  const node = b.dom.window.document.querySelector('#achievement-filter'); node.value = filter; node.dispatchEvent(new b.dom.window.Event('change'));
}

test('built raid achievements: picker entry has 77 Russian cards, all 77 available (#63) and focus return without a run or writes', async () => {
  const b = await openRaid({ start: false }), doc = b.dom.window.document;
  try {
    const before = raidStorageSnapshot(b.dom), opener = doc.querySelector('#picker-history'); opener.focus(); opener.click();
    doc.querySelector('#history-section').value = 'achievements';
    doc.querySelector('#history-section').dispatchEvent(new b.dom.window.Event('change'));
    assert.equal(b.raid.state, null); assert.equal(doc.querySelector('#history-modal').hidden, false);
    assert.equal(doc.querySelectorAll('.achievement-record').length, 77);
    assert.equal(doc.querySelectorAll('.achievement-record progress').length, 77);
    assert.equal(doc.querySelector('#history-type').parentElement.hidden, true); assert.equal(doc.querySelector('#achievement-filter').parentElement.hidden, false);
    assert.match(doc.querySelector('#history-modal').textContent, /Достижения|77/);
    builtAchievementFilter(b, 'unlocked'); assert.equal(doc.querySelectorAll('.achievement-record').length, 0);
    builtAchievementFilter(b, 'pending'); assert.equal(doc.querySelectorAll('.achievement-record').length, 77);
    doc.querySelector('#history-close').click(); assert.equal(doc.activeElement, opener); assert.equal(doc.querySelector('#history-modal').hidden, true);
    assert.deepEqual(raidStorageSnapshot(b.dom), before); assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('built raid achievements: menu reader blocks background skills, chains and trophy taps, but preserves the running game and RNG', async () => {
  const b = await openRaid(), { raid, dom } = b, doc = dom.window.document;
  try {
    raid.state.board[35] = { type: 'trophy', appearance: 0 }; raid.saveRun();
    doc.querySelector('#menu-btn').click(); const before = JSON.stringify(raid.state), saved = raidStorageSnapshot(dom);
    const open = doc.querySelector('#menu-achievements'); open.focus(); open.click();
    raid.activateSkill('boostdmg'); raid.tryExtendChain(0); raid.resolveChain(); assert.equal(raid.claimTrophy(35), false);
    assert.equal(JSON.stringify(raid.state), before); assert.deepEqual(raidStorageSnapshot(dom), saved);
    doc.querySelector('#history-close').click(); assert.equal(doc.activeElement, open);
    doc.querySelector('#menu-resume').click(); assert.deepEqual(b.errors, []);
  } finally { dom.window.close(); }
});

test('built raid run save: event ornament cells (festive gear, valentine loot, fortune cookie) round-trip through the checkpoint validator', async () => {
  let b = await openRaid();
  try {
    const s = b.raid.state;
    s.board[0] = { type: 'ornament', valentineLoot: { kind: 'gift', id: 'val_water_shell_box', year: 2027 } };
    s.board[1] = { type: 'ornament', fortune: true };
    s.board[2] = { type: 'ornament', festiveGear: { kind: 'garland', classId: 'adventurer' } };
    s.board[3] = { type: 'ornament', ornamentId: 'tree_test_ornament', isArtifact: true };
    assert.equal(b.raid.saveRun(), true, 'event ornament cells must not poison the checkpoint save');
    const saved = raidStorageSnapshot(b.dom);
    b.dom.window.close();
    b = await openRaid({ saved, start: false });
    b.dom.window.document.querySelector('#picker-resume').click();
    const resumed = b.raid.state.board.map(cell => JSON.parse(JSON.stringify(cell)));
    assert.deepEqual(resumed[0], { type: 'ornament', valentineLoot: { kind: 'gift', id: 'val_water_shell_box', year: 2027 } });
    assert.deepEqual(resumed[1], { type: 'ornament', fortune: true });
    assert.deepEqual(resumed[2], { type: 'ornament', festiveGear: { kind: 'garland', classId: 'adventurer' } });
    assert.equal(resumed[3].ornamentId, 'tree_test_ornament');
    assert.equal(resumed[3].isArtifact, true);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('built raid run save: picnic and spring loot survive reload, invalid cells preserve the last checkpoint', async () => {
  let b = await openRaid();
  try {
    const cells = [
      { picnicLoot: { kind: 'artifact', id: 'picnic_mangal', year: 2027 } },
      { picnicLoot: { kind: 'item', id: 'pic_fire_coal_bucket', year: 2027 } },
      { picnicLoot: { kind: 'page', id: 'recipe_2', year: 2027 } },
      { picnicLoot: { kind: 'page', id: 'tale_adventurer', year: 2027 } },
      { springLoot: { kind: 'seed', id: 'spr_fire_pyromaniac', year: 2027 } },
      ...['pilot', 'monster'].map(capsuleKind => ({ springLoot: { kind: 'capsule', capsuleKind, year: 2027 } })),
    ].map(payload => ({ type: 'ornament', ...payload }));
    const board = b.raid.state.board;
    cells.forEach((cell, i) => { board[i] = cell; });
    assert.equal(b.raid.saveRun(), true);
    const page = cells[2].picnicLoot;
    for (const cell of [
      { ...cells[0], type: 'coin' }, { ...cells[0], fortune: true },
      { ...cells[0], ...cells[4] }, { ...cells[1], isArtifact: true },
      ...[{ kind: 'item' }, { id: 'recipe_33' }, { id: 'tale_missing' }, { year: '2027' },
        { year: 2027.5 }, { extra: true }].map(patch => ({ type: 'ornament', picnicLoot: { ...page, ...patch } })),
      { type: 'ornament', springLoot: { kind: 'capsule', capsuleKind: 'other', year: 2027 } },
    ]) {
      board[0] = cell;
      assert.equal(b.raid.saveRun(), false, JSON.stringify(cell));
    }
    const saved = raidStorageSnapshot(b.dom);
    b.dom.window.close();
    b = await openRaid({ saved, start: false });
    b.dom.window.document.querySelector('#picker-resume').click();
    assert.deepEqual(JSON.parse(JSON.stringify(b.raid.state.board.slice(0, cells.length))), cells);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('built raid achievements: actual XP milestone notifies without stealing focus; a partial level draft cannot be bypassed by the reader', async () => {
  const b = await openRaid(), { raid, dom } = b, doc = dom.window.document;
  try {
    raid.state.hero.level = 4; raid.state.hero.xp = 98; raid.addResource({ type: 'xp', variant: 0 });
    await until(() => raid.getLocalAchievements().catalog[28].unlocked);
    const notice = doc.querySelector('#achievement-notice'); assert.equal(notice.hidden, false); assert.match(notice.textContent, /Достижение: Первые открытия/);
    assert.equal(raid.state.pendingModal, 'level'); doc.querySelector('.lv-card').click();
    const before = JSON.stringify([raid.state.hero, raid.state.levelDraft, raid.state.menuCandidates, raid.state.rngSeeds]);
    doc.querySelector('#menu-btn').click(); doc.querySelector('#menu-achievements').click(); assert.equal(doc.querySelector('#history-modal').hidden, true);
    assert.equal(JSON.stringify([raid.state.hero, raid.state.levelDraft, raid.state.menuCandidates, raid.state.rngSeeds]), before);
    doc.querySelector('#menu-resume').click(); doc.querySelectorAll('.lv-card')[1].click(); doc.querySelector('.lv-confirm').click();
    await until(() => !raid.state.pendingModal); assert.equal(raid.openAchievements(), true);
    builtAchievementFilter(b, 'unlocked'); assert.equal(doc.querySelectorAll('.achievement-record').length, 1);
    assert.equal(doc.querySelector('progress').value, 100); assert.match(doc.querySelector('progress').getAttribute('aria-label'), /100%/);
    assert.deepEqual(b.errors, []);
  } finally { dom.window.close(); }
});

test('built raid achievements: profile quota warning is visible during play; explicit retry preserves the checkpoint and adds partial progress once', async () => {
  const b = await openRaid({ setup(window) {
    window.blockAchievements = true; const set = window.Storage.prototype.setItem;
    window.Storage.prototype.setItem = function(key, value) { if (key === 'raid:magitech:history' && window.blockAchievements) throw new window.DOMException('quota', 'QuotaExceededError'); return set.call(this, key, value); };
  } }), { raid, dom } = b, doc = dom.window.document;
  try {
    builtBroken(raid); const checkpoint = dom.window.localStorage.getItem('raid:magitech:activeRun');
    assert.equal(doc.querySelector('#progress-status').hidden, false); assert.match(doc.querySelector('#progress-status').textContent, /Достижения пока не записаны/);
    assert.equal(JSON.parse(checkpoint).state.achievementRun.earned[73], 3);
    doc.querySelector('#menu-btn').click(); doc.querySelector('#menu-restart').click();
    assert.match(doc.querySelector('#restart-confirm-text').textContent, /достижения.*резервную запись/); doc.querySelector('#restart-cancel').click();
    doc.querySelector('#menu-btn').click(); const retryCheckpoint = dom.window.localStorage.getItem('raid:magitech:activeRun');
    doc.querySelector('#menu-history').click();
    doc.querySelector('#history-section').value = 'achievements'; doc.querySelector('#history-section').dispatchEvent(new dom.window.Event('change'));
    assert.equal(doc.querySelector('#history-retry').hidden, false);
    dom.window.blockAchievements = false; doc.querySelector('#history-retry').click();
    assert.match(doc.querySelector('[data-achievement-id="73"]').textContent, /3%|3\s*\/\s*100/); assert.equal(doc.querySelector('#history-retry').hidden, true);
    assert.equal(doc.querySelector('#progress-status').hidden, true); const raw = dom.window.localStorage.getItem('raid:magitech:history');
    doc.querySelector('#history-retry').click(); assert.equal(dom.window.localStorage.getItem('raid:magitech:history'), raw);
    assert.equal(dom.window.localStorage.getItem('raid:magitech:activeRun'), retryCheckpoint); assert.deepEqual(b.errors, []);
  } finally { dom.window.close(); }
});

test('built raid achievements: validated active backup reconciles failed profile progress on reload without resuming or replaying a turn', async () => {
  let b = await openRaid({ setup(window) {
    const set = window.Storage.prototype.setItem;
    window.Storage.prototype.setItem = function(key, value) { if (key === 'raid:magitech:history') throw new window.DOMException('quota', 'QuotaExceededError'); return set.call(this, key, value); };
  } });
  try {
    builtBroken(b.raid); const rawRun = b.dom.window.localStorage.getItem('raid:magitech:activeRun');
    for (let n = 0; n < 3; n++) {
      const snapshot = raidStorageSnapshot(b.dom); assert.deepEqual(b.errors, []); b.dom.window.close();
      b = await openRaid({ start: false, saved: snapshot }); const doc = b.dom.window.document;
      assert.equal(b.raid.state, null); assert.equal(b.raid.getLocalAchievements().catalog[72].progress, 3);
      assert.equal(b.dom.window.localStorage.getItem('raid:magitech:activeRun'), rawRun); assert.equal(doc.querySelector('#picker-resume').hidden, false);
      doc.querySelector('#picker-achievements').click(); assert.match(doc.querySelector('[data-achievement-id="73"]').textContent, /3%/);
      assert.deepEqual(b.errors, []);
    }
    b.dom.window.document.querySelector('#history-close').click(); b.dom.window.document.querySelector('#picker-resume').click();
    assert.equal(b.raid.state.turn, 0); assert.equal(b.raid.getLocalAchievements().catalog[72].progress, 3);
  } finally { b.dom.window.close(); }
});

test('built raid achievements: terminal backup recovers partial and final achievements together with one game and never resurrects the run', async () => {
  let b = await openRaid({ setup(window) {
    const set = window.Storage.prototype.setItem;
    window.Storage.prototype.setItem = function(key, value) { if (key === 'raid:magitech:history') throw new window.DOMException('quota', 'QuotaExceededError'); return set.call(this, key, value); };
  } });
  try {
    builtBroken(b.raid); endBuiltRaid(b.raid); await until(() => b.raid.state.pendingModal === 'gameover');
    const record = JSON.parse(b.dom.window.localStorage.getItem('raid:magitech:activeRun')).record;
    assert.equal(record.achievements[73], 3); assert.equal(record.achievements[36], 100); assert.equal(record.achievements[67], 100);
    [...b.dom.window.document.querySelectorAll('#modal-body button')].find(node => node.textContent === 'Достижения').click();
    assert.equal(b.dom.window.document.querySelector('#history-retry').hidden, false);
    b = await reloadRaid(b); const { raid, dom } = b, doc = dom.window.document;
    assert.equal(raid.state, null); assert.equal(doc.querySelector('#picker-resume').hidden, true);
    const profile = raid.getLocalHistory(); assert.equal(profile.classes.adventurer.games, 1); assert.equal(profile.achievements.progress[73], 3);
    assert.equal(profile.achievements.progress[36], 100); assert.equal(profile.achievements.progress[67], 100);
    const raw = dom.window.localStorage.getItem('raid:magitech:history'); b = await reloadRaid(b);
    assert.equal(b.dom.window.localStorage.getItem('raid:magitech:history'), raw); assert.equal(b.raid.resumeSavedRun(), false); assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('built raid achievements: damage identity and Last Stand survive a level-menu reload without duplicate special progress or a false finished game', async () => {
  let b = await openRaid();
  try {
    let { raid, dom } = b; raid.state.hero.xp = 98; raid.state.hero.hp = 1; raid.state.lastStand = 1; raid.state.forceCoins = 1;
    const skull = raid.makeSkull(false, true, 2); Object.assign(skull, { hp: 1, def: 0, atk: 0 }); raid.state.board[2] = { type: 'skull', skull };
    for (const slot of [0, 1, 2]) raid.tryExtendChain(slot); raid.resolveChain(); await until(() => raid.state.pendingModal === 'level');
    assert.ok(raid.state.arrivals.some(event => event.cause === 34));
    b = await reloadRaid(b); ({ raid, dom } = b); const doc = dom.window.document; doc.querySelector('#picker-resume').click();
    assert.equal(raid.state.pendingModal, 'level'); assert.equal(raid.getLocalAchievements().catalog[45].progress, 1);
    const cards = doc.querySelectorAll('.lv-card'); cards[0].click(); cards[1].click(); doc.querySelector('.lv-confirm').click();
    await until(() => !raid.state.resolving && !raid.state.pendingModal);
    assert.equal(raid.state.over, false); assert.equal(raid.state.turn, 1);
    const profile = raid.getLocalHistory(); assert.equal(profile.achievements.progress[34], 100); assert.equal(profile.achievements.progress[61], 100);
    assert.equal(profile.achievements.progress[46], 1); assert.equal(profile.achievements.progress[67] || 0, 0); assert.equal(profile.classes.adventurer.games, 0);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('built raid achievements: incompatible achievement data is visibly rejected and cannot erase or execute alongside valid class settings', async () => {
  const profile = { format: 'lunapark-raid-magitech-history', version: 1, revision: 0, records: Array.from({ length: 6 }, () => []),
    classes: Object.fromEntries(classIds.map(id => [id, { games: 0, kills: 0, best: [0, 0, 0] }])), completed: [], last: null,
    achievements: { version: 1, progress: { 0: 100 }, runs: [] } };
  const raw = JSON.stringify(profile), b = await openRaid({ start: false, saved: { 'raid:magitech:history': raw } }), doc = b.dom.window.document;
  try {
    doc.querySelector('#picker-history').click();
    doc.querySelector('#history-section').value = 'achievements'; doc.querySelector('#history-section').dispatchEvent(new b.dom.window.Event('change'));
    assert.equal(doc.querySelectorAll('.achievement-record').length, 0);
    assert.match(doc.querySelector('#history-status').textContent, /повреждена|несовместима/);
    doc.querySelector('#history-close').click();
    launchMagitechMech(doc);
    if (doc.querySelector('#beginner-guide.show')) doc.querySelector('#guide-close')?.click();
    builtBroken(b.raid);
    assert.equal(b.dom.window.localStorage.getItem('raid:magitech:history'), raw); assert.ok(b.raid.state); assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});


test('built raid achievements: records/achievements entries open their named section instead of the last visited section', async () => {
  const b = await openRaid({ start: false }), doc = b.dom.window.document;
  try {
    doc.getElementById('picker-history').click();
    assert.equal(doc.getElementById('history-section').value, 'records');
    doc.getElementById('history-section').value = 'achievements';
    doc.getElementById('history-section').dispatchEvent(new b.dom.window.Event('change'));
    assert.equal(doc.querySelectorAll('.achievement-record').length, 77);
    doc.getElementById('history-close').click();
    doc.getElementById('picker-history').click();
    assert.equal(doc.getElementById('history-section').value, 'records');
    doc.getElementById('history-close').click();
    launchMagitechMech(doc);
    if (doc.querySelector('#beginner-guide.show')) doc.querySelector('#guide-close')?.click();
    endBuiltRaid(b.raid); await until(() => b.raid.state.pendingModal === 'gameover');
    const buttons = [...doc.querySelectorAll('#modal-body button')]; buttons.find(n => n.textContent === 'Достижения').click();
    assert.equal(doc.getElementById('history-section').value, 'achievements'); doc.getElementById('history-close').click();
    buttons.find(n => n.textContent === 'Рекорды и статистика').click(); assert.equal(doc.getElementById('history-section').value, 'records');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});


// Raid's small SDK-only shell is separate from the laboratory API stand above.
// No Telegram API request or signed player profile is used in these tests.
function raidTelegramStub({ version = '8.0', overrides = {} } = {}) {
  const calls = [], events = new Map(); let back;
  const tg = {
    initData: 'SYNTHETIC_UI_ONLY_NOT_AUTH', initDataUnsafe: { user: { id: 701 } }, platform: 'android', version,
    viewportStableHeight: 680, viewportHeight: 680,
    safeAreaInset: { top: 24, bottom: 18, left: 0, right: 0 },
    contentSafeAreaInset: { top: 8, bottom: 0, left: 0, right: 0 },
    ready() { calls.push('ready'); }, expand() { calls.push('expand'); },
    isVersionAtLeast(minimum) { return Number(version) >= Number(minimum); },
    disableVerticalSwipes() { calls.push('disableVerticalSwipes'); this.isVerticalSwipesEnabled = false; },
    setHeaderColor(color) { calls.push('header:' + color); },
    setBackgroundColor(color) { calls.push('background:' + color); },
    enableClosingConfirmation() { calls.push('enableClosingConfirmation'); this.isClosingConfirmationEnabled = true; },
    disableClosingConfirmation() { calls.push('disableClosingConfirmation'); this.isClosingConfirmationEnabled = false; },
    close() { calls.push('close'); },
    onEvent(name, fn) { assert.equal(events.has(name), false, 'register SDK event once'); events.set(name, fn); },
    BackButton: {
      isVisible: false,
      show() { calls.push('back:show'); this.isVisible = true; },
      hide() { calls.push('back:hide'); this.isVisible = false; },
      onClick(fn) { assert.equal(back, undefined); back = fn; },
    },
    ...overrides,
  };
  for (const name of ['CloudStorage']) Object.defineProperty(tg, name, {
    get() { throw new Error('Raid shell must not read ' + name); },
  });
  return { tg, calls, events, fire: (name, payload) => events.get(name)?.(payload), back: () => back?.() };
}
const telegramRaidUrl = 'https://raid.test/?telegram=1#raid_legacy_owner=701';
function raidStorage(window) { return Object.fromEntries(Object.entries(window.localStorage)); }
function raidPointer(window, target, type, pointerId = 1, extra = {}) {
  const event = new window.Event(type, { bubbles: true, cancelable: true });
  for (const [key, value] of Object.entries({ pointerId, isPrimary: true, button: 0, ...extra })) Object.defineProperty(event, key, { value });
  target.dispatchEvent(event);
}
function raidDrag(b, pointerId = 1) {
  const { window } = b.dom, doc = window.document;
  const cell = index => doc.querySelector(`.cell[data-idx="${index}"]`);
  raidPointer(window, cell(0), 'pointerdown', pointerId);
  for (const index of [1, 2]) {
    doc.elementFromPoint = () => cell(index);
    raidPointer(window, window, 'pointermove', pointerId);
  }
  assert.deepEqual(Array.from(b.raid.state.selected), [0, 1, 2]);
}

test('built raid Telegram is opt-in; ordinary browser stays SDK/network-free even with an injected object', async () => {
  const stub = raidTelegramStub();
  const { dom, errors } = await openRaid({ start: false, setup(window) { window.Telegram = { WebApp: stub.tg }; } });
  try {
    assert.deepEqual(stub.calls, []);
    assert.equal(dom.window.document.documentElement.classList.contains('telegram-preview'), false);
    assert.equal(dom.window.document.querySelector('script[src]'), null);
    assert.equal(dom.window.document.querySelector('#picker-telegram-status').hidden, true);
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

test('built raid Telegram calls ready/expand/swipe protection once, without server auth, API, cloud or autoplay', async () => {
  // Content packs are the one thing the app may fetch, and only lazily; every
  // other request (auth, cloud, API, audio) must stay mocked out below.
  const stub = raidTelegramStub(), requests = [];
  const { dom, raid, errors } = await openRaid({ url: telegramRaidUrl, start: false, setup(window) {
    window.Telegram = { WebApp: stub.tg };
    window.fetch = (...args) => { requests.push(args); throw new Error('Raid must stay local'); };
  } });
  try {
    const doc = dom.window.document;
    assert.equal(raid.state, null);
    for (const method of ['ready', 'expand', 'disableVerticalSwipes']) assert.equal(stub.calls.filter(c => c === method).length, 1);
    assert.equal(stub.tg.BackButton.isVisible, false);
    assert.equal(stub.tg.isClosingConfirmationEnabled, false);
    assert.match(doc.querySelector('#picker-telegram-status').textContent, /Telegram · android · облачный профиль/);
    assert.equal(doc.querySelector('#picker-telegram-status').hidden, false);
    assert.equal(doc.documentElement.style.getPropertyValue('--raid-tg-height'), '680px');
    assert.equal(doc.documentElement.style.getPropertyValue('--raid-tg-safe-top'), '24px');
    assert.equal(doc.documentElement.style.getPropertyValue('--raid-tg-content-top'), '8px');
    assert.equal(doc.querySelector('script[src]'), null, 'reuse loaded SDK');
    stub.fire('activated'); stub.fire('activated');
    assert.equal(raid.state, null);
    const packRequests = requests.filter(([url]) => String(url).includes('/content/advent/'));
    const otherRequests = requests.filter(([url]) => !String(url).includes('/content/advent/'));
    assert.deepEqual(otherRequests, []);
    for (const [url] of packRequests) assert.match(String(url), /\/miniapp_preview\/content\/advent\/(manifest-v3|\d{4}-\d{2}(?:-v2)?)\.json$/);
    assert.doesNotMatch(JSON.stringify(raidStorage(dom.window)), /SYNTHETIC_UI_ONLY_NOT_AUTH/);
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

for (const mode of ['no-data', 'old-client', 'missing-methods', 'throwing-methods']) test(`built raid Telegram ${mode} degrades visibly without breaking local game`, async () => {
  const overrides = mode === 'no-data' ? { initData: '' }
    : mode === 'missing-methods' ? { ready: undefined, expand: undefined, BackButton: undefined, onEvent: undefined, disableVerticalSwipes: undefined }
      : mode === 'throwing-methods' ? Object.fromEntries(['ready', 'expand', 'disableVerticalSwipes', 'setHeaderColor', 'setBackgroundColor', 'onEvent', 'enableClosingConfirmation', 'disableClosingConfirmation'].map(name => [name, () => { throw new Error('old SDK'); }])) : {};
  const stub = raidTelegramStub({ version: mode === 'old-client' ? '7.6' : '8.0', overrides });
  const { dom, raid, errors } = await openRaid({ url: telegramRaidUrl, setup(window) { window.Telegram = { WebApp: stub.tg }; } });
  try {
    assert.ok(raid.state && raid.state.board.length === 36);
    assert.match(dom.window.document.querySelector('#picker-telegram-status').textContent,
      mode === 'no-data' ? /Профиль Telegram не определён/ : /свайпы Telegram не отключены/);
    if (mode === 'no-data' || mode === 'old-client') assert.ok(!stub.calls.includes('disableVerticalSwipes'));
    dom.window.document.querySelector('#menu-btn').click();
    assert.equal(dom.window.document.querySelector('#menu-modal').classList.contains('show'), true);
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

test('built raid Telegram SDK loader is async and bounded; errors/timeouts stay playable and late success can connect', async () => {
  for (const failure of ['error', 'timeout']) {
    const stub = raidTelegramStub(); let timeout;
    const { dom, raid, errors } = await openRaid({ url: telegramRaidUrl, setup(window) {
      const original = window.setTimeout.bind(window);
      window.setTimeout = (fn, delay, ...args) => delay === 8000 ? (timeout = fn, 0) : original(fn, delay, ...args);
    } });
    try {
      const doc = dom.window.document, script = doc.querySelector('script[src]');
      assert.equal(script.src, 'https://telegram.org/js/telegram-web-app.js'); assert.equal(script.async, true);
      if (failure === 'error') script.onerror(); else timeout();
      assert.match(doc.querySelector('#picker-telegram-status').textContent, /жесты Telegram не защищены/);
      assert.ok(raid.state && raid.state.board.length === 36);
      const before = JSON.stringify(raid.state);
      dom.window.Telegram = { WebApp: stub.tg }; script.onload(); script.onload();
      assert.equal(stub.calls.filter(c => c === 'ready').length, 1);
      assert.equal(JSON.stringify(raid.state), before);
      assert.match(doc.querySelector('#menu-telegram-status').textContent, /^Telegram/);
      assert.deepEqual(errors, []);
    } finally { dom.window.close(); }
  }
});

test('built raid Telegram viewport changes honor stability, safe-area events and finite pixel limits', async () => {
  const stub = raidTelegramStub();
  const { dom, raid, errors } = await openRaid({ url: telegramRaidUrl, setup(window) { window.Telegram = { WebApp: stub.tg }; } });
  try {
    const style = dom.window.document.documentElement.style, before = JSON.stringify(raid.state);
    stub.tg.viewportStableHeight = 340; stub.tg.viewportHeight = 350;
    stub.fire('viewportChanged', { isStateStable: false });
    assert.equal(style.getPropertyValue('--raid-tg-height'), '680px');
    stub.fire('viewportChanged', { isStateStable: true });
    assert.equal(style.getPropertyValue('--raid-tg-height'), '340px');
    stub.tg.safeAreaInset = { top: 0, bottom: 21, left: 36, right: 36 };
    stub.tg.contentSafeAreaInset = { top: 18, bottom: 2, left: 0, right: 0 };
    stub.fire('safeAreaChanged'); stub.fire('contentSafeAreaChanged');
    assert.equal(style.getPropertyValue('--raid-tg-safe-left'), '36px');
    assert.equal(style.getPropertyValue('--raid-tg-content-top'), '18px');
    for (const invalid of [NaN, Infinity, -1, '700', 'url(https://example.invalid)', 10001]) {
      stub.tg.viewportStableHeight = invalid; stub.tg.viewportHeight = invalid;
      stub.tg.safeAreaInset.top = invalid; stub.fire('viewportChanged', { isStateStable: true });
      assert.equal(style.getPropertyValue('--raid-tg-height'), '340px');
      assert.equal(style.getPropertyValue('--raid-tg-safe-top'), '0px');
    }
    stub.tg.viewportHeight = 580; stub.fire('activated');
    assert.equal(style.getPropertyValue('--raid-tg-height'), '580px');
    assert.equal(JSON.stringify(raid.state), before);
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

test('built raid Telegram Back handles startup readers/editor/Escape and live menus without a turn or reward bypass', async () => {
  const stub = raidTelegramStub();
  const { dom, raid, errors } = await openRaid({ url: telegramRaidUrl, start: false, setup(window) { window.Telegram = { WebApp: stub.tg }; } });
  const doc = dom.window.document;
  try {
    for (const id of ['picker-history']) {
      doc.querySelector('#' + id).focus(); doc.querySelector('#' + id).click();
      await until(() => stub.tg.BackButton.isVisible);
      stub.back(); await until(() => !stub.tg.BackButton.isVisible);
      assert.equal(doc.querySelector('#history-modal').hidden, true);
      assert.equal(doc.activeElement.id, id); assert.equal(raid.state, null);
    }
    doc.querySelector('.class-config-btn').click(); await until(() => stub.tg.BackButton.isVisible);
    doc.querySelector('#class-picker').dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await until(() => !stub.tg.BackButton.isVisible);
    assert.equal(doc.querySelector('#class-editor').hidden, true);
    doc.querySelector('.class-config-btn').click(); await until(() => stub.tg.BackButton.isVisible);
    stub.back(); await until(() => !stub.tg.BackButton.isVisible);
    launchMagitechMech(doc);
    if (doc.querySelector('#beginner-guide.show')) doc.querySelector('#guide-close')?.click();
    assert.equal(stub.tg.isClosingConfirmationEnabled, true);
    const before = JSON.stringify(raid.state);
    assert.equal(stub.tg.BackButton.isVisible, false, 'native Close remains at the run root');
    doc.querySelector('#menu-btn').click(); assert.equal(doc.querySelector('#menu-modal').classList.contains('show'), true);
    stub.back(); assert.equal(doc.querySelector('#menu-modal').classList.contains('show'), false);
    doc.querySelector('#menu-btn').click(); doc.querySelector('#menu-help').click(); stub.back();
    assert.equal(doc.querySelector('#help-modal').classList.contains('show'), false);
    if (doc.querySelector('#menu-modal').classList.contains('show')) stub.back();
    doc.querySelector('#menu-btn').click(); doc.querySelector('#menu-restart').click(); stub.back();
    assert.equal(doc.querySelector('#restart-modal').classList.contains('show'), false);
    if (doc.querySelector('#menu-modal').classList.contains('show')) stub.back();
    assert.equal(JSON.stringify(raid.state), before);
    doc.querySelector('#stats-btn').click(); assert.equal(raid.state.pendingModal, 'stats');
    stub.back(); await until(() => !raid.state.pendingModal);
    assert.equal(raid.state.turn, 0);
    raid.state.hero.xp = 100; raid.checkLevelUp();
    const menu = JSON.stringify(raid.state.menuCandidates), rng = JSON.stringify(raid.state.rngSeeds);
    stub.back();
    assert.equal(raid.state.pendingModal, 'level');
    assert.equal(JSON.stringify(raid.state.menuCandidates), menu); assert.equal(JSON.stringify(raid.state.rngSeeds), rng);
    assert.match(doc.querySelector('#flash').textContent, /Сначала заверши ход/);
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

for (const cancel of ['pointercancel', 'deactivated', 'pagehide', 'visibilitychange']) test(`built raid ${cancel} discards a 3-cell gesture instead of resolving it, and stray pointerup stays inert`, async () => {
  const stub = raidTelegramStub();
  const b = await openRaid({ url: telegramRaidUrl, setup(window) { window.Telegram = { WebApp: stub.tg }; } });
  try {
    const { window } = b.dom, before = JSON.stringify(b.raid.state);
    raidDrag(b);
    if (cancel === 'pointercancel') raidPointer(window, window, cancel);
    else if (cancel === 'deactivated') stub.fire(cancel);
    else if (cancel === 'pagehide') window.dispatchEvent(new window.Event(cancel));
    else { Object.defineProperty(window.document, 'visibilityState', { value: 'hidden' }); window.document.dispatchEvent(new window.Event(cancel)); }
    assert.equal(JSON.stringify(b.raid.state), before);
    raidPointer(window, window, 'pointerup');
    stub.fire('activated'); await new Promise(resolve => setTimeout(resolve, 1100));
    assert.equal(JSON.stringify(b.raid.state), before);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('built raid gesture is owned by one pointer; other fingers cannot restart, extend or commit it', async () => {
  const b = await openRaid(); const { window } = b.dom, doc = window.document;
  try {
    const cell = index => doc.querySelector(`.cell[data-idx="${index}"]`);
    raidPointer(window, cell(4), 'pointerdown', 4, { isPrimary: false });
    raidPointer(window, cell(4), 'pointerdown', 4, { button: 2 });
    assert.equal(b.raid.state.selected.length, 0);
    raidPointer(window, cell(0), 'pointerdown', 1);
    raidPointer(window, cell(1), 'pointerdown', 2);
    doc.elementFromPoint = () => cell(1);
    raidPointer(window, window, 'pointermove', 2); raidPointer(window, window, 'pointerup', 2);
    assert.deepEqual(Array.from(b.raid.state.selected), [0]);
    raidPointer(window, window, 'pointermove', 1);
    doc.elementFromPoint = () => cell(2); raidPointer(window, window, 'pointermove', 1);
    assert.deepEqual(Array.from(b.raid.state.selected), [0, 1, 2]);
    raidPointer(window, window, 'pointerup', 1);
    await until(() => !b.raid.state.resolving);
    assert.equal(b.raid.state.turn, 1); assert.equal(b.raid.state.selected.length, 0);
    raidPointer(window, window, 'pointercancel', 1); raidPointer(window, window, 'pointerup', 1);
    assert.equal(b.raid.state.turn, 1);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('built raid Telegram deactivate/reopen requires explicit Continue and preserves level→shop→one enemy turn', async () => {
  let stub = raidTelegramStub();
  let b = await openRaid({ url: telegramRaidUrl, setup(window) { window.Telegram = { WebApp: stub.tg }; } });
  try {
    let { raid } = b, doc = b.dom.window.document, s = raid.state;
    s.forceCoins = 1; s.hero.hp = 10; s.hero.xp = 99; s.hero.xpLevelCum = 99;
    s.hero.gold = 99; s.goldEarned = 99;
    s.board[0] = { type: 'skull', skull: Object.assign(raid.makeSkull(false), { hp: 1, atk: 0 }) };
    s.board[1] = { type: 'chain' }; s.board[2] = { type: 'coin' };
    s.board[3] = { type: 'chain' }; s.board[4] = { type: 'potion' };
    [0, 1, 2, 3, 4].forEach(index => raid.tryExtendChain(index)); raid.resolveChain();
    await until(() => s.pendingModal === 'level');
    doc.querySelectorAll('.lv-card')[1].click(); doc.querySelectorAll('.lv-card')[0].click();
    const menu = JSON.parse(JSON.stringify(s.menuCandidates)), rng = JSON.stringify(s.rngSeeds);
    stub.back(); assert.equal(s.pendingModal, 'level');
    stub.fire('deactivated'); const saved = raidStorage(b.dom.window);
    assert.deepEqual(b.errors, []); b.dom.window.close();
    stub = raidTelegramStub();
    b = await openRaid({ url: telegramRaidUrl, start: false, saved, setup(window) { window.Telegram = { WebApp: stub.tg }; } });
    raid = b.raid; doc = b.dom.window.document;
    stub.fire('activated'); stub.fire('viewportChanged', { isStateStable: true });
    assert.equal(raid.state, null, 'SDK lifecycle never autoplays a saved run');
    assert.equal(stub.tg.isClosingConfirmationEnabled, false);
    assert.equal(doc.querySelector('#picker-resume').hidden, false);
    doc.querySelector('#picker-resume').click(); s = raid.state;
    assert.equal(stub.tg.isClosingConfirmationEnabled, true);
    assert.equal(s.pendingModal, 'level'); assert.equal(s.turn, 0);
    assert.deepEqual(Array.from(s.levelDraft), [1, 0]);
    assert.deepEqual(JSON.parse(JSON.stringify(s.menuCandidates)), menu); assert.equal(JSON.stringify(s.rngSeeds), rng);
    stub.back(); assert.equal(s.pendingModal, 'level');
    doc.querySelector('.lv-confirm').click(); await until(() => s.pendingModal === 'gold');
    const shop = JSON.stringify(s.menuCandidates), shopRng = JSON.stringify(s.rngSeeds);
    stub.back(); stub.fire('deactivated'); stub.fire('activated');
    assert.equal(s.pendingModal, 'gold'); assert.equal(JSON.stringify(s.menuCandidates), shop); assert.equal(JSON.stringify(s.rngSeeds), shopRng);
    const pick = s.menuCandidates.findIndex(item => !item.scroll);
    doc.querySelectorAll('button.shop-item')[pick].click(); await until(() => !s.resolving);
    assert.equal(s.turn, 1); assert.equal(s.arrivals.length, 0);
    assert.equal(s.hero.xp, 1); assert.equal(s.hero.gold, 1);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

// The first phone report exposed three gaps in the synthetic-host acceptance:
// protected launch messages, a root Back loop, and a shrinking board wrapper.
for (const telegram of [false, true]) test(`built raid ${telegram ? 'Telegram' : 'browser'} layout reserves a real footer row and cannot shrink below the board`, async () => {
  const stub = raidTelegramStub();
  const b = await openRaid({ url: telegram ? telegramRaidUrl : 'https://raid.test/', setup(window) { window.Telegram = { WebApp: stub.tg }; } });
  try {
    const doc = b.dom.window.document, style = node => b.dom.window.getComputedStyle(doc.querySelector(node));
    assert.equal(style('.board-wrap').flexShrink, '0');
    assert.match(style('.board-wrap').gridTemplateRows, /minmax\(180px,\s*1fr\) auto/);
    assert.equal(style('#board').contain, 'size', 'percentage SVG contents cannot inflate the intrinsic grid height');
    assert.equal(style('.board-foot').position, 'static');
    assert.equal(style('.board-foot').transform, 'none');
    assert.equal(style('.shell').overflowY, 'auto', 'short viewports scroll instead of overlapping HP');
    assert.equal(style('#menu-modal .menu-card').overflowY, 'auto', 'Close stays reachable in a short browser too');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('built raid Telegram leaves native Close at the gameplay root; nested Back never loops into a new menu', async () => {
  const stub = raidTelegramStub();
  const b = await openRaid({ url: telegramRaidUrl, setup(window) { window.Telegram = { WebApp: stub.tg }; } });
  try {
    const doc = b.dom.window.document;
    await until(() => !stub.tg.BackButton.isVisible);
    assert.equal(stub.tg.isClosingConfirmationEnabled, true);
    const state = JSON.stringify(b.raid.state);
    doc.querySelector('#menu-btn').click(); await until(() => stub.tg.BackButton.isVisible);
    stub.back(); await until(() => !stub.tg.BackButton.isVisible);
    assert.equal(doc.querySelector('#menu-modal').classList.contains('show'), false);
    stub.back(); // A stale host event at root must not open the menu again.
    assert.equal(doc.querySelector('#menu-modal').classList.contains('show'), false);
    assert.equal(JSON.stringify(b.raid.state), state);
    b.raid.state.hero.xp = 100; b.raid.checkLevelUp();
    await until(() => !stub.tg.BackButton.isVisible);
    const pending = JSON.stringify(b.raid.state);
    stub.back();
    assert.equal(JSON.stringify(b.raid.state), pending, 'Back cannot dismiss or pick mandatory rewards');
    assert.equal(stub.calls.includes('close'), false);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('built raid Telegram explicit Close checkpoints and cancels only the uncommitted gesture before requesting native exit', async () => {
  const stub = raidTelegramStub();
  const b = await openRaid({ url: telegramRaidUrl, setup(window) { window.Telegram = { WebApp: stub.tg }; } });
  try {
    const doc = b.dom.window.document;
    b.raid.state.hero.hp = 31;
    raidDrag(b);
    doc.querySelector('#menu-btn').click();
    assert.equal(doc.querySelector('#menu-close').textContent, 'Закрыть Mini App');
    doc.querySelector('#menu-close').click();
    assert.deepEqual(stub.calls.filter(c => c === 'close'), ['close']);
    const saved = JSON.parse(b.dom.window.localStorage.getItem('raid:magitech:tg:701:activeRun'));
    assert.equal(saved.status, 'active'); assert.equal(saved.state.hero.hp, 31); assert.equal(saved.state.turn, 0);
    assert.equal(b.raid.state.over, false); assert.equal(b.raid.state.selected.length, 0);
    raidPointer(b.dom.window, b.dom.window, 'pointerup');
    assert.equal(b.raid.state.turn, 0);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

for (const failure of ['missing', 'throwing']) test(`built raid Telegram ${failure} close method stays visible and leaves a usable native exit`, async () => {
  const stub = raidTelegramStub({ overrides: { close: failure === 'missing' ? undefined : () => { throw new Error('unsupported close'); } } });
  const b = await openRaid({ url: telegramRaidUrl, setup(window) { window.Telegram = { WebApp: stub.tg }; } });
  try {
    const doc = b.dom.window.document, before = JSON.stringify(b.raid.state);
    doc.querySelector('#menu-btn').click(); doc.querySelector('#menu-close').click();
    assert.match(doc.querySelector('#menu-telegram-status').textContent, /закрытия.*Telegram/);
    assert.equal(JSON.stringify(b.raid.state), before);
    stub.back(); await until(() => !stub.tg.BackButton.isVisible);
    assert.equal(doc.querySelector('#menu-modal').classList.contains('show'), false);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('built raid ordinary-browser Close is explicitly menu-only and never invokes an injected Telegram object', async () => {
  const stub = raidTelegramStub();
  const b = await openRaid({ setup(window) { window.Telegram = { WebApp: stub.tg }; } });
  try {
    const doc = b.dom.window.document, before = JSON.stringify(b.raid.state);
    doc.querySelector('#menu-btn').click();
    assert.equal(doc.querySelector('#menu-close').textContent, 'Закрыть меню');
    doc.querySelector('#menu-close').click();
    assert.equal(doc.querySelector('#menu-modal').classList.contains('show'), false);
    assert.equal(JSON.stringify(b.raid.state), before); assert.deepEqual(stub.calls, []);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('built raid failed exit checkpoint requires explicit discard, offers cancellation/Back/Escape and guards stale confirmations', async () => {
  const stub = raidTelegramStub();
  const b = await openRaid({ url: telegramRaidUrl, setup(window) { window.Telegram = { WebApp: stub.tg }; } });
  try {
    const { window } = b.dom, doc = window.document, original = window.Storage.prototype.setItem;
    let fail = true;
    window.Storage.prototype.setItem = function (key, value) { if (fail && key.endsWith(':activeRun')) throw new Error('quota'); return original.call(this, key, value); };
    const openExit = () => { doc.querySelector('#menu-btn').click(); doc.querySelector('#menu-close').focus(); doc.querySelector('#menu-close').click(); };
    for (const cancel of ['button', 'back', 'escape']) {
      openExit(); assert.equal(doc.querySelector('#exit-modal').classList.contains('show'), true);
      assert.match(doc.querySelector('#exit-confirm-text').textContent, /не удалось сохранить/i);
      assert.equal(doc.activeElement.id, 'exit-cancel');
      if (cancel === 'button') doc.querySelector('#exit-cancel').click();
      else if (cancel === 'back') stub.back();
      else doc.querySelector('#exit-modal').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      assert.equal(doc.querySelector('#exit-modal').classList.contains('show'), false);
      assert.equal(doc.activeElement.id, 'menu-close');
      assert.equal(stub.calls.includes('close'), false);
    }
    openExit(); fail = false; b.raid.newGame(2);
    assert.equal(doc.querySelector('#exit-modal').classList.contains('show'), false);
    doc.querySelector('#exit-confirm').click();
    assert.equal(stub.calls.includes('close'), false, 'an earlier run cannot confirm exit of this run');
    fail = true; openExit();
    const before = JSON.stringify(b.raid.state);
    doc.querySelector('#exit-confirm').click(); doc.querySelector('#exit-confirm').click();
    assert.equal(stub.calls.filter(c => c === 'close').length, 1);
    assert.equal(JSON.stringify(b.raid.state), before);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('built raid Close preserves a reversible reward draft, then reopen→Continue has no reroll or bypass', async () => {
  let stub = raidTelegramStub();
  let b = await openRaid({ url: telegramRaidUrl, setup(window) { window.Telegram = { WebApp: stub.tg }; } });
  try {
    b.raid.state.hero.xp = 100; b.raid.checkLevelUp();
    let doc = b.dom.window.document;
    doc.querySelectorAll('.lv-card')[1].click(); doc.querySelectorAll('.lv-card')[0].click();
    const expected = JSON.stringify([b.raid.state.hero, b.raid.state.menuCandidates, b.raid.state.rngSeeds]);
    // A visible menu could have been opened before the pending reward arrived.
    doc.querySelector('#menu-btn').click(); doc.querySelector('#menu-close').click();
    assert.equal(stub.calls.filter(c => c === 'close').length, 1);
    assert.equal(JSON.stringify([b.raid.state.hero, b.raid.state.menuCandidates, b.raid.state.rngSeeds]), expected);
    const saved = raidStorage(b.dom.window); b.dom.window.close();
    stub = raidTelegramStub();
    b = await openRaid({ url: telegramRaidUrl, start: false, saved, setup(window) { window.Telegram = { WebApp: stub.tg }; } });
    assert.equal(b.raid.state, null);
    doc = b.dom.window.document; doc.querySelector('#picker-resume').click();
    assert.equal(b.raid.state.pendingModal, 'level'); assert.deepEqual(Array.from(b.raid.state.levelDraft), [1, 0]);
    assert.deepEqual(JSON.parse(JSON.stringify([b.raid.state.hero, b.raid.state.menuCandidates, b.raid.state.rngSeeds])), JSON.parse(expected));
    assert.equal(b.raid.state.turn, 0); assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

// Phone feedback: compact choices retain every trade-off; duplicated full
// modifiers are an optional view, never another reward roll or an extra pick.
for (const kind of ['gold', 'armor']) test(`built raid compact reward ${kind}: details are optional, accessible and pure`, async () => {
  let b = await openRaid();
  try {
    const { raid } = b, s = raid.state, doc = b.dom.window.document;
    if (kind === 'gold') { s.hero.gold = 100; raid.checkGoldBox(); }
    else { s.upgradeBar = 100; raid.checkUpgradeBar(); }
    const grid = doc.querySelector('#equipment-choices');
    const details = doc.querySelector('.reward-details-toggle');
    assert.ok(grid && details, 'separate details control, not nested inside a purchase button');
    assert.equal(details.getAttribute('aria-controls'), grid.id);
    assert.equal(details.getAttribute('aria-expanded'), 'false');
    const states = [...grid.querySelectorAll('.item-state')];
    assert.equal(states.length, kind === 'gold' ? 6 : 8);
    assert.ok(states.every(n => n.hidden && b.dom.window.getComputedStyle(n).display === 'none'));
    assert.ok([...grid.querySelectorAll('.item-change')].every(n => !n.hidden));
    assert.ok([...grid.querySelectorAll('button')].every(n => !n.querySelector('button, summary, input')));
    const expected = JSON.stringify([s.hero, s.equipment, s.menuCandidates, s.rngSeeds, s.turn]);
    for (let n = 0; n < 2; n++) {
      details.focus(); details.click();
      assert.equal(details.getAttribute('aria-expanded'), 'true');
      assert.ok(states.every(n => !n.hidden && b.dom.window.getComputedStyle(n).display !== 'none'));
      assert.ok(states.every(n => n.textContent.trim()), 'full before/after remain available');
      doc.querySelector('.shop-summary-toggle').click();
      assert.equal(details.hidden, true, 'do not offer a details action for the hidden choice list');
      doc.querySelector('.shop-summary-toggle').click();
      assert.equal(details.hidden, false);
      details.click();
      assert.equal(details.getAttribute('aria-expanded'), 'false');
    }
    assert.equal(JSON.stringify([s.hero, s.equipment, s.menuCandidates, s.rngSeeds, s.turn]), expected);
    raid.saveRun(); const saved = raidStorage(b.dom.window); b.dom.window.close();
    b = await openRaid({ start: false, saved });
    assert.equal(b.raid.state, null);
    b.dom.window.document.querySelector('#picker-resume').click();
    assert.equal(b.raid.state.pendingModal, kind);
    assert.deepEqual(JSON.parse(JSON.stringify([b.raid.state.hero, b.raid.state.equipment, b.raid.state.menuCandidates, b.raid.state.rngSeeds, b.raid.state.turn])), JSON.parse(expected));
    assert.equal(b.dom.window.document.querySelector('.reward-details-toggle').getAttribute('aria-expanded'), 'false');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('built raid compact reward frame: stable title, scrolling body, small art and usable touch actions', async () => {
  const b = await openRaid();
  try {
    const doc = b.dom.window.document, style = sel => b.dom.window.getComputedStyle(doc.querySelector(sel));
    b.raid.state.hero.xp = 100; b.raid.checkLevelUp();
    assert.equal(style('.modal-card').display, 'flex');
    assert.equal(style('#modal-body').overflowY, 'auto');
    assert.ok(parseFloat(style('.lv-stat-icon').height) <= 40);
    assert.ok(parseFloat(style('.lv-icon-box').width) <= 60);
    assert.ok(parseFloat(style('.lv-card').minHeight) >= 44);
    assert.ok(parseFloat(style('.lv-confirm').minHeight) >= 44);
    assert.ok(parseFloat(style('.help-card .btn').minHeight) >= 44);
    assert.ok(parseFloat(style('.lv-name').fontSize) >= 13);
    assert.ok(parseFloat(style('.lv-line').fontSize) >= 11);
    assert.equal(style('.lv-actions').bottom, '0px');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('built raid compact reward openings reset both old outer and inner scroll without rerolling a draft', async () => {
  const b = await openRaid();
  try {
    const doc = b.dom.window.document;
    const card = doc.querySelector('.modal-card'), body = doc.querySelector('#modal-body');
    card.scrollTop = 500; body.scrollTop = 500;
    b.raid.state.upgradeBar = 100; b.raid.checkUpgradeBar();
    assert.deepEqual([card.scrollTop, body.scrollTop], [0, 0]);
    card.scrollTop = 500; body.scrollTop = 500;
    doc.querySelector('.lv-card').click();
    b.raid.state.hero.gold = 100; b.raid.checkGoldBox();
    assert.deepEqual([card.scrollTop, body.scrollTop], [0, 0]);
    doc.querySelector('button.shop-item').click();
    card.scrollTop = 500; body.scrollTop = 500;
    b.raid.showSkullModal(b.raid.makeSkull(false, true, 4));
    assert.deepEqual([card.scrollTop, body.scrollTop], [0, 0]);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

// jsdom cannot lay out the board; supply explicit viewport-relative rectangles.
// Chromium acceptance separately exercises real geometry, scroll and touch.
function feedbackGeometry(b) {
  const { window } = b.dom, doc = window.document;
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 393 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 700 });
  const offset = { x: 0, y: 0 };
  const rect = (x, y, width, height) => ({ x, y, left: x, top: y, width, height, right: x + width, bottom: y + height });
  const rows = { 'hud-hp': [15, 550, 180, 34], 'hud-armor': [200, 550, 178, 34], 'hud-xp': [15, 590, 180, 34], 'hud-gold': [200, 590, 178, 34], 'hud-upgrade': [15, 660, 363, 6] };
  for (const [id, values] of Object.entries(rows)) {
    const node = doc.getElementById(id); assert.ok(node, id + ' is an explicit stable effect target');
    node.getBoundingClientRect = () => rect(...values);
  }
  for (const node of doc.querySelectorAll('.cell')) {
    const index = Number(node.dataset.idx);
    node.getBoundingClientRect = () => rect(20 + index % 6 * 58 + offset.x, 155 + Math.floor(index / 6) * 58 + offset.y, 54, 54);
  }
  doc.querySelector('.shell').getBoundingClientRect = () => rect(0, 0, 393, 700);
  return offset;
}
function feedbackNodes(doc, target, kind = '') {
  return [...doc.querySelectorAll('#raid-effects .float-fx')].filter(n => n.dataset.target === target && (!kind || n.classList.contains(kind)));
}

test('built raid localized feedback: enemy HP/armor at the hit cell and hero damage at HP, surviving rerender', async () => {
  const b = await openRaid();
  try {
    const doc = b.dom.window.document; feedbackGeometry(b);
    const s = b.raid.state;
    s.board[0] = { type: 'skull', skull: Object.assign(b.raid.makeSkull(false, false), { hp: 30, maxHp: 30, def: 2, atk: 0 }) };
    s.pierce = 1;
    b.raid.hitSkullAt(0, 5, { direct: true });
    b.raid.damageHero(4, false, true);
    await until(() => feedbackNodes(doc, '.cell[data-idx="0"]', 'hurt').length === 1);
    assert.match(feedbackNodes(doc, '.cell[data-idx="0"]', 'hurt')[0].textContent, /−3.*HP/);
    assert.match(feedbackNodes(doc, '.cell[data-idx="0"]', 'armor')[0].textContent, /−2/);
    assert.match(feedbackNodes(doc, '#hud-hp', 'hurt')[0].textContent, /−4.*HP/);
    assert.equal(doc.querySelectorAll('#board .float-fx').length, 0, 'cell art/innerHTML must not own ephemeral numbers');
    assert.equal(doc.querySelector('#raid-effects').getAttribute('aria-hidden'), 'true');
    const popup = feedbackNodes(doc, '.cell[data-idx="0"]', 'hurt')[0];
    b.raid.endEnemyTurn();
    assert.equal(popup.isConnected, true, 'clearing/reusing the cell art cannot erase the hit');
    const expected = JSON.stringify(s);
    await new Promise(r => setTimeout(r, 75));
    assert.equal(JSON.stringify(s), expected, 'repositioning/animation does not mutate gameplay or RNG');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('built raid localized feedback: potion/armor/XP/gold/UP and mana use their actual recipient, previews stay silent', async () => {
  const b = await openRaid();
  try {
    const doc = b.dom.window.document; feedbackGeometry(b); const s = b.raid.state;
    s.hero.hp = 20; s.hero.armor = 1;
    for (let n = 0; n < 3; n++) b.raid.addResource({ type: 'potion' });
    s.hero.armor = s.hero.maxArmor - 0.25;
    b.raid.addResource({ type: 'shield' });
    b.raid.addResource({ type: 'xp' }); b.raid.addResource({ type: 'coin' });
    s.hero.armor = s.hero.maxArmor; b.raid.addResource({ type: 'shield' });
    b.raid.installSkillOption(b.raid.prepareSkillOption('heal')); s.skillCooldowns.heal = 5;
    // A normal render rebuilds the four skills; use the live UI to show them.
    doc.querySelector('#stats-btn').click(); doc.querySelector('#modal-body .btn').click();
    b.raid.addResource({ type: 'potion', variant: 1, skillSlot: 0 });
    assert.match(feedbackNodes(doc, '#hud-hp', 'heal')[0].textContent, /\+6.*HP/);
    assert.equal(feedbackNodes(doc, '#hud-hp', 'heal').length, 1, 'one synchronous burst, not three overlapping heal labels');
    assert.match(feedbackNodes(doc, '#hud-armor', 'armor')[0].textContent, /\+0\.25.*брони/, 'fractional applied gains must not be rounded to +0');
    assert.match(feedbackNodes(doc, '#hud-xp', 'xp')[0].textContent, /\+2/);
    assert.match(feedbackNodes(doc, '#hud-gold', 'gold')[0].textContent, /\+2/);
    assert.match(feedbackNodes(doc, '#hud-upgrade', 'upgrade')[0].textContent, /\+2/);
    assert.match(feedbackNodes(doc, '.skill[data-slot="0"]', 'mana')[0].textContent, /−1/);
    const count = doc.querySelectorAll('.float-fx').length, preview = JSON.parse(JSON.stringify(s));
    b.raid.addResource({ type: 'potion' }, preview); b.raid.addResource({ type: 'coin' }, preview);
    assert.equal(doc.querySelectorAll('.float-fx').length, count, 'detached chain preview cannot emit applied feedback');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('built raid localized feedback: anchors follow scroll/resize, hide offscreen, expire without animation events and clear on a new run', async () => {
  const b = await openRaid();
  try {
    const doc = b.dom.window.document, offset = feedbackGeometry(b);
    const s = b.raid.state;
    s.board[8] = { type: 'skull', skull: Object.assign(b.raid.makeSkull(false, false), { hp: 50, maxHp: 50, def: 0, atk: 0 }) };
    b.raid.hitSkullAt(8, 3, { direct: false });
    const popup = feedbackNodes(doc, '.cell[data-idx="8"]', 'hurt')[0];
    await until(() => parseFloat(popup.style.left) > 0);
    const x = parseFloat(popup.style.left), y = parseFloat(popup.style.top);
    assert.ok(Math.abs(x - 163) < 2 && Math.abs(y - 240) < 2);
    offset.x = 15; offset.y = -80;
    await until(() => Math.abs(parseFloat(popup.style.top) - (y - 80)) < 2);
    assert.ok(Math.abs(parseFloat(popup.style.left) - (x + 15)) < 2);
    offset.y = -1000;
    await until(() => popup.hidden);
    offset.y = 0;
    await until(() => !popup.hidden);
    await until(() => !popup.isConnected, 2000);
    b.raid.damageHero(1, false, true);
    assert.equal(feedbackNodes(doc, '#hud-hp').length, 1);
    b.raid.newGame(1);
    assert.equal(doc.querySelectorAll('.float-fx').length, 0);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('built raid localized feedback: enemy healing, fire and poison ticks and blocked hero armor do not fall back to board center', async () => {
  const b = await openRaid();
  try {
    const doc = b.dom.window.document; feedbackGeometry(b); const s = b.raid.state;
    const skull = (type, fields) => Object.assign(b.raid.makeSkull(false, type > 0, type), { atk: 0, def: 0, enteredTurn: -1 }, fields);
    s.board[0] = { type: 'skull', skull: skull(4, { hp: 20, maxHp: 20 }) };
    s.board[7] = { type: 'skull', skull: skull(0, { hp: 3, maxHp: 10 }) };
    b.raid.applySpecialAbilities();
    assert.match(feedbackNodes(doc, '.cell[data-idx="7"]', 'heal')[0].textContent, /\+7.*HP/);
    s.board[0] = { type: 'sword' };
    Object.assign(s.board[7].skull, { hp: 20, maxHp: 20, burn: true, fireDamage: 2, poison: [3, 0, 0] });
    b.raid.endEnemyTurn();
    assert.match(feedbackNodes(doc, '.cell[data-idx="7"]', 'hurt')[0].textContent, /−5.*HP/);
    s.board[7].skull.atk = 3; s.turn = 5; s.hero.armor = 4; s.durability = 0;
    b.raid.processEnemyAttack();
    assert.match(feedbackNodes(doc, '#hud-armor', 'armor')[0].textContent, /−3/);
    assert.equal(feedbackNodes(doc, '#hud-hp', 'hurt').length, 0, 'absorbed volley did not damage HP');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('built raid localized feedback: board-wide stress is bounded and resume never replays old decorations', async () => {
  let b = await openRaid();
  try {
    const doc = b.dom.window.document; feedbackGeometry(b);
    const s = b.raid.state;
    s.pierce = 1;
    s.board = Array.from({ length: 36 }, () => ({ type: 'skull', skull: Object.assign(b.raid.makeSkull(false, false), { hp: 100, maxHp: 100, atk: 0, def: 1 }) }));
    for (let i = 0; i < 36; i++) b.raid.hitSkullAt(i, 2, { direct: false });
    assert.ok(doc.querySelectorAll('.float-fx').length <= 64);
    assert.ok(doc.querySelectorAll('.float-fx').length >= 36);
    assert.ok([...doc.querySelectorAll('.float-fx')].every(n => n.parentElement.id === 'raid-effects'));
    const layerStyle = b.dom.window.getComputedStyle(doc.querySelector('#raid-effects'));
    assert.equal(layerStyle.pointerEvents, 'none'); assert.equal(layerStyle.position, 'fixed');
    b.raid.saveRun(); const expected = JSON.parse(JSON.stringify([s.hero, s.board, s.rngSeeds]));
    const saved = raidStorage(b.dom.window); b.dom.window.close();
    b = await openRaid({ saved, start: false });
    assert.equal(b.raid.state, null);
    b.dom.window.document.querySelector('#picker-resume').click();
    assert.deepEqual(JSON.parse(JSON.stringify([b.raid.state.hero, b.raid.state.board, b.raid.state.rngSeeds])), expected);
    assert.equal(b.dom.window.document.querySelectorAll('.float-fx').length, 0);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

// Account ID below is a UI-only local namespace, never server authentication.
const testerRaidUrl = 'https://raid.test/?telegram=1';
function localAccountSDK(id) { return { initData: 'LOCAL_PROFILE_NOT_AUTH', initDataUnsafe: { user: { id } }, ready() {} }; }
const scopedRaidKey = (id, key) => `raid:magitech:tg:${id}:${key.slice(5)}`;
async function openAccountRaid(id, options = {}) {
  const sdk = localAccountSDK(id);
  return openRaid({ ...options, url: options.url || testerRaidUrl, setup(window) {
    window.Telegram = { WebApp: sdk };
    options.setup?.(window, sdk);
  } });
}

test('built raid tester profiles: a tester starts fresh without reading/copying legacy owner or browser progress', async () => {
  const owner = await openRaid();
  let tester;
  try {
    owner.raid.unlockClass('mage'); owner.raid.levelUpClass('mage');
    owner.raid.state.hero.hp = 13; owner.raid.saveRun();
    const legacy = raidStorage(owner.dom.window);
    tester = await openAccountRaid(71001, { saved: legacy, start: false });
    assert.equal(tester.raid.state, null);
    assert.equal(tester.raid.savedRunInfo(), null);
    assert.equal(tester.raid.classLevelOf('mage'), 0);
    assert.equal(tester.dom.window.document.querySelector('#picker-resume').hidden, true);
    tester.raid.newGame(88); tester.raid.unlockClass('ranger'); tester.raid.setSelectedClassId('ranger'); tester.raid.saveRun();
    for (const [key, value] of Object.entries(legacy)) assert.equal(tester.dom.window.localStorage.getItem(key), value);
    assert.ok(tester.dom.window.localStorage.getItem(scopedRaidKey(71001, 'raid:activeRun')));
    assert.ok(tester.dom.window.localStorage.getItem(scopedRaidKey(71001, 'raid:classLevels')));
    assert.match(tester.dom.window.document.querySelector('#picker-profile-status').textContent, /71001/);
    assert.deepEqual(tester.errors, []);
  } finally { owner.dom.window.close(); tester?.dom.window.close(); }
});

test('built raid tester profiles: two accounts on the same origin preserve independent drafts, classes, settings, history and RNG', async () => {
  let a = await openAccountRaid(71002), b;
  try {
    a.raid.unlockClass('mage'); for (let n = 0; n < 4; n++) a.raid.levelUpClass('mage');
    a.raid.setSelectedClassId('mage'); assert.equal(a.raid.saveClassConfig('mage', a.raid.defaultClassConfig('mage')), true);
    endBuiltRaid(a.raid); await until(() => a.raid.state.over);
    a.raid.newGame(19); a.raid.state.hero.hp = 21; a.raid.state.hero.xp = 100; a.raid.checkLevelUp();
    a.dom.window.document.querySelectorAll('.lv-card')[1].click(); a.raid.saveRun();
    const expected = JSON.parse(JSON.stringify([a.raid.state.hero, a.raid.state.board, a.raid.state.menuCandidates, a.raid.state.levelDraft, a.raid.state.rngSeeds]));
    const first = raidStorage(a.dom.window), config = a.raid.getClassConfig('mage');
    const profile = JSON.parse(JSON.stringify(a.raid.getLocalHistory()));
    for (const name of ['class', 'classLevels', 'classConfigs', 'mode', 'difficulty', 'trophyRemaining', 'activeRun', 'history']) {
      assert.ok(Object.hasOwn(first, scopedRaidKey(71002, 'raid:' + name)), 'missing account-scoped ' + name);
    }
    a.dom.window.close();
    b = await openAccountRaid(71003, { saved: first });
    assert.equal(b.raid.classLevelOf('mage'), 0);
    assert.equal(b.raid.getLocalHistory().classes.adventurer.games, 0);
    b.raid.unlockClass('rogue'); b.raid.state.hero.hp = 37; b.raid.saveRun();
    const both = raidStorage(b.dom.window);
    for (const [key, value] of Object.entries(first)) assert.equal(both[key], value, 'B changed A: ' + key);
    b.dom.window.close();
    a = await openAccountRaid(71002, { saved: both, start: false });
    assert.equal(a.raid.state, null); a.dom.window.document.querySelector('#picker-resume').click();
    assert.deepEqual(JSON.parse(JSON.stringify([a.raid.state.hero, a.raid.state.board, a.raid.state.menuCandidates, a.raid.state.levelDraft, a.raid.state.rngSeeds])), expected);
    assert.equal(a.raid.classLevelOf('mage'), 5); assert.equal(a.raid.classLevelOf('rogue'), 0);
    assert.deepEqual(JSON.parse(JSON.stringify(a.raid.getClassConfig('mage'))), JSON.parse(JSON.stringify(config)));
    assert.equal(a.raid.getLocalHistory().classes.adventurer.games, 1);
    assert.deepEqual(JSON.parse(JSON.stringify(a.raid.getLocalHistory())), profile, 'B cannot alter A records, class totals or achievement progress');
    assert.deepEqual(a.errors, []); assert.deepEqual(b.errors, []);
  } finally { a.dom.window.close(); b?.dom.window.close(); }
});

for (const id of [undefined, 0, -1, 1.5, '71006', Infinity]) test(`built raid tester profiles: missing or invalid SDK identity ${id} never falls back to shared persistent storage`, async () => {
  const legacy = { 'raid:magitech:classLevels': '{"adventurer":1,"mage":10}', 'raid:magitech:activeRun': 'not this profile' };
  const b = await openAccountRaid(id, { saved: legacy });
  try {
    assert.equal(b.raid.classLevelOf('mage'), 0);
    assert.equal(b.raid.saveRun(), false);
    assert.deepEqual(raidStorage(b.dom.window), legacy);
    assert.match(b.dom.window.document.querySelector('#picker-profile-status').textContent, /не определён|не определен/);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('built raid tester profiles: delayed SDK selects account before Continue but cannot rebind a started anonymous run', async () => {
  for (const started of [false, true]) {
    const fixture = await openAccountRaid(71007); fixture.raid.state.hero.hp = 12; fixture.raid.saveRun();
    const saved = raidStorage(fixture.dom.window); fixture.dom.window.close();
    const b = await openRaid({ url: testerRaidUrl, saved, start: started });
    try {
      assert.equal(b.raid.savedRunInfo(), null);
      b.dom.window.Telegram = { WebApp: localAccountSDK(71007) };
      b.dom.window.document.querySelector('script[src]').onload();
      if (!started) {
        assert.ok(b.raid.savedRunInfo()); b.dom.window.document.querySelector('#picker-resume').click(); assert.equal(b.raid.state.hero.hp, 12);
      } else {
        assert.equal(b.raid.saveRun(), false);
        assert.deepEqual(raidStorage(b.dom.window), saved, 'late SDK must not overwrite this account with an anonymous run');
      }
      assert.deepEqual(b.errors, []);
    } finally { b.dom.window.close(); }
  }
});

test('built raid tester profiles: account changes stop writes; other account storage events cannot conflict this run', async () => {
  let sdk; const b = await openAccountRaid(71008, { setup(window, value) { sdk = value; } });
  try {
    b.raid.saveRun(); const before = raidStorage(b.dom.window), raw = JSON.stringify(b.raid.state);
    const otherKey = scopedRaidKey(71009, 'raid:magitech:activeRun');
    b.dom.window.localStorage.setItem(otherKey, 'other account');
    b.dom.window.dispatchEvent(new b.dom.window.StorageEvent('storage', { key: otherKey, newValue: 'other account' }));
    assert.equal(b.raid.saveStatus.state, 'saved'); assert.equal(JSON.stringify(b.raid.state), raw);
    sdk.initDataUnsafe.user.id = 71009;
    assert.equal(b.raid.saveRun(), false);
    for (const [key, value] of Object.entries(before)) assert.equal(b.dom.window.localStorage.getItem(key), value);
    assert.equal(b.dom.window.localStorage.getItem(otherKey), 'other account');
    assert.match(b.dom.window.document.querySelector('#menu-profile-status').textContent, /смен|заново/);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

// The redesign is a separate product/URL, never a migration of the trial.
const magitechKey = key => `raid:magitech:${key.slice(5)}`;
const magitechAccountKey = (id, key) => `raid:magitech:tg:${id}:${key.slice(5)}`;
const openMagitech = options => openRaid({ ...options, variant: 'magitech' });
// launchMagitechMech hoisted above
const magitechElements = ['fire', 'air', 'earth', 'water'];
// Explicit RELEASED-v1 fixture, only in tests. Production never downgrades a v2
// save or imports a classic one. Remove ALL new gameplay metadata, not just v2.
function releasedMagitechCheckpoint(value) {
  const data = JSON.parse(JSON.stringify(value)); data.version = 1; delete data.combat;
  for (const cell of data.state.board) {
    delete cell.element;
    if (cell.skull) { delete cell.skull.element; delete cell.skull.secondaryElement; }
  }
  return data;
}

async function reopenMagitech(previous, options = {}) {
  previous.dom.window.dispatchEvent(new previous.dom.window.Event('pagehide'));
  const saved = raidStorage(previous.dom.window);
  assert.deepEqual(previous.errors, []);
  previous.dom.window.close();
  return openMagitech({ saved, start: false, ...options });
}

test('magitech build: standalone contains modular ES bundle, cache-busted assets and intact monster sprites', () => {
  const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
  const { buildSync } = require('esbuild');
  const html = BUILT_HTML;
  const buildId = html.match(/<meta name="raid-build" content="([a-f0-9]+)">/)?.[1] || '';
  assert.ok(buildId.length === 12, 'built page declares a 12-char build fingerprint');
  // 2.5 MiB: headroom that survives a feature, not a limit we hit exactly (Hangar Picnic module + scene CSS).
  assert.ok(Buffer.byteLength(html, 'utf8') < 2.5 * 1024 * 1024, 'externalized standalone bundle stays under 2.5 MiB');
  // The raw size guards the repository; this guards what a player actually
  // downloads. Pages and most hosts serve the page gzipped, so a page that is
  // comfortably under the raw cap can still become a slow first load.
  const gzipped = require('node:zlib').gzipSync(Buffer.from(html, 'utf8'), { level: 9 }).length;
  assert.ok(gzipped < 700 * 1024, `page stays under 700 KiB gzipped (now ${gzipped} bytes)`);
  const js = buildSync({ entryPoints: [path.join(root, 'miniapp_preview/src/main.js')], bundle: true, format: 'iife', target: 'es2020', charset: 'utf8', write: false }).outputFiles[0].text;
  const css = fs.readFileSync(path.join(root, 'miniapp_preview/raid_magitech.css'), 'utf8');
  assert.ok(js.length > 200000 && html.includes('function bootRaidApp()'));
  assert.ok(html.includes(`miniapp_preview/assets/lich_phylactery.webp?v=${buildId}`));
  assert.ok(html.includes(`miniapp_preview/assets/raid_trophy.webp?v=${buildId}`));
  assert.doesNotMatch(html, /__(?:RAID_BUILD|RAID_SCENE_\w+)__|\/\*__(?:SCRIPT|STYLE)__\*\//);
  assert.match(css, /\[hidden\]\s*\{\s*display:\s*none\s*!important/);
  assert.match(css, /\.raid-intro\s*\{[^}]*flex:\s*0 0 auto;/, 'mobile introduction grows with its notice, never clips it to a fixed flex basis');
  const landscape = css.slice(css.indexOf('@media (max-height: 610px) and (min-width: 721px)'));
  assert.match(landscape, /\.raid-intro-copy\s*\{\s*display:\s*none;/, 'short landscape prioritizes the location controls over the headline');
  const sprites = JSON.parse(fs.readFileSync(path.join(root, 'miniapp_preview/raid_monsters.json'), 'utf8'));
  const catalog = sprites.special_catalog, ready = catalog.ready_types;
  assert.deepEqual(catalog.expected_types, Array.from({ length: 31 }, (_, i) => i + 2));
  assert.deepEqual(ready, [...new Set(ready)].sort((a, b) => a - b));
  assert.equal(catalog.complete, catalog.expected_types.every(type => ready.includes(type)), 'staging cannot masquerade as all 31 special skins');
  const portraitIds = Object.keys(sprites.sources);
  assert.equal(portraitIds.length, 16 + 4 * ready.length);
  const portraits = {};
  const original = crypto.createHash('sha256'); let originalCount = 0;
  for (const id of portraitIds) {
    const filePath = path.join(root, 'miniapp_preview/assets/monsters', `${id}.webp`);
    assert.ok(fs.existsSync(filePath), `missing monster portrait ${id}.webp`);
    const bytes = fs.readFileSync(filePath);
    assert.equal(bytes.toString('ascii', 0, 4), 'RIFF'); assert.equal(bytes.toString('ascii', 8, 12), 'WEBP');
    const image = 'data:image/webp;base64,' + bytes.toString('base64');
    portraits[id] = image;
    const source = sprites.sources[id];
    if (!source.generated) {
      assert.ok(source.file.endsWith('.jpg')); originalCount++;
      original.update(id + '\0' + image + '\0');
    } else {
      assert.equal(id, `${source.element}_special_${String(source.enemy_type).padStart(2, '0')}`);
      assert.ok(ready.includes(source.enemy_type)); assert.equal(source.mechanics_changed, false);
      assert.deepEqual(source.size, [96, 96]);
    }
  }
  const previousVariants = Object.fromEntries(Object.entries(portraits).filter(([key]) => sprites.sources[key].generated && sprites.sources[key].enemy_type <= 21));
  {
    assert.equal(Object.keys(previousVariants).length, 80);
    const digest = crypto.createHash('sha256');
    for (const [key, value] of Object.entries(previousVariants)) digest.update(key + '\0' + JSON.stringify(value) + '\0');
    assert.equal(digest.digest('hex'), '512b9409775e4b0a99aa55fed6a13afd6775fed88d7047b4951ebfce204af454', 'previously accepted variants stay byte-identical');
  }
  assert.deepEqual(ready, catalog.expected_types, 'all 31 unique special types must now be ready, including Lich32');
  assert.equal(catalog.complete, true);
  const allPrevious = {
    portraits: Object.fromEntries(Object.entries(portraits).filter(([key]) => !key.endsWith('_special_32'))),
    sources: Object.fromEntries(Object.entries(sprites.sources).filter(([key]) => !key.endsWith('_special_32'))),
    palettes: sprites.special_palettes,
  };
  for (const [section, expected, count] of [
    ['portraits', '1adcc2cd55efb0d8f9584d37dbabab8cd40f51a0d4c7d99693a9fa83314af62d', 136],
    ['sources', '3a1fcdfb3e987487802e4730e4403721c99153d5642930727691b3ab71ac65ef', 136],
    ['palettes', '29480bbee0b92e4e07b9d1c0635db3e8720f59570be4e29cd90eaed2d2d29f77', 4],
  ]) {
    assert.equal(Object.keys(allPrevious[section]).length, count);
    const digest = crypto.createHash('sha256');
    for (const [key, value] of Object.entries(allPrevious[section])) digest.update(key + '\0' + JSON.stringify(value) + '\0');
    assert.equal(digest.digest('hex'), expected, 'PR131 art, source records and palettes must not be regenerated');
  }
  assert.equal(originalCount, 16);
  assert.equal(original.digest('hex'), 'cbcc769edcee82eb1627effa2ba085f675cbdb342fb11e377dad2a82cd918cc1', 'all 16 approved temporary crops stay byte-identical');
  for (const element of ['fire', 'air', 'earth', 'water']) {
    const images = ready.map(type => portraits[`${element}_special_${String(type).padStart(2, '0')}`]);
    assert.equal(new Set(images).size, ready.length, 'every READY type has a distinct portrait, not a renamed duplicate');
  }
});

test('magitech fork: pre-run appearance previews are cosmetic and persist only in the separate profile', async () => {
  let b = await openMagitech({ start: false });
  try {
    const doc = b.dom.window.document, before = JSON.stringify(b.raid.state), classicKeys = Object.keys(raidStorage(b.dom.window)).filter(k => !k.startsWith('raid:magitech:'));
    doc.querySelector('.picker-card-btn:not(.locked)').click(); doc.querySelector('.mech-go-button').click();
    for (const region of ['fire', 'air', 'earth', 'water']) {
      doc.querySelector(`button[data-raid-region="${region}"]`).click();
      assert.equal(doc.documentElement.dataset.raidRegion, region);
      assert.equal(doc.querySelector(`button[data-raid-region="${region}"]`).getAttribute('aria-pressed'), 'true');
      assert.equal(JSON.stringify(b.raid.state), before);
    }
    assert.equal(b.dom.window.localStorage.getItem(magitechKey('raid:appearance')), 'water');
    assert.deepEqual(Object.keys(raidStorage(b.dom.window)).filter(k => !k.startsWith('raid:magitech:')), classicKeys);
    doc.querySelector('#region-back-button').click();
    b = await reopenMagitech(b);
    assert.equal(b.dom.window.document.documentElement.dataset.raidRegion, 'water'); assert.equal(b.raid.state, null);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech fork: partial level choice resumes explicitly without rerolling or auto-confirming', async () => {
  let b = await openMagitech();
  try {
    const doc = b.dom.window.document; b.raid.state.hero.xp = 100; b.raid.checkLevelUp();
    assert.equal(b.raid.state.pendingModal, 'level');
    doc.querySelectorAll('.lv-card')[0].click(); doc.querySelectorAll('.lv-card')[1].click();
    doc.querySelectorAll('.lv-card')[0].click();
    b.raid.saveRun();
    const expected = JSON.parse(JSON.stringify([b.raid.state.hero, b.raid.state.rngSeeds, b.raid.state.menuCandidates, b.raid.state.levelDraft]));
    b = await reopenMagitech(b);
    assert.equal(b.raid.state, null); b.dom.window.document.querySelector('#picker-resume').click();
    assert.equal(b.raid.state.pendingModal, 'level');
    assert.deepEqual(JSON.parse(JSON.stringify([b.raid.state.hero, b.raid.state.rngSeeds, b.raid.state.menuCandidates, b.raid.state.levelDraft])), expected);
    assert.equal(b.dom.window.document.querySelector('.lv-confirm').disabled, true);
    assert.equal(b.dom.window.document.querySelectorAll('.lv-card.picked').length, 1);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech fork: assigned portraits retain the same UID node and next-run preview cannot change combat elements', async () => {
  const b = await openMagitech({ start: false });
  try {
    const doc = b.dom.window.document;
    launchMagitechMech(doc);
    // A genuine new-game board has no enemies; use an explicit survivor fixture.
    b.raid.state.board[0] = { type: 'skull', skull: Object.assign(b.raid.makeSkull(false, false, 0), { hp: 30, maxHp: 30, atk: 0, def: 0, enteredTurn: -1 }) };
    b.raid.endEnemyTurn();
    const cell = doc.querySelector('.cell.type-skull'), img = cell.querySelector('img');
    assert.match(img.src, /miniapp_preview\/assets\/monsters\/.*\.webp\?v=/);
    b.raid.endEnemyTurn();
    assert.equal(cell.querySelector('img'), img, 'surviving UID keeps its image through a full render');
    const before = JSON.stringify(b.raid.state);
    doc.querySelector('button[data-raid-region="fire"]').click();
    assert.equal(cell.querySelector('img'), img); assert.equal(JSON.stringify(b.raid.state), before);
    assert.equal(b.raid.baseDamage(), 3); assert.equal(b.raid.swordDamage(3), 9);
    assert.match(doc.querySelector('#raid-prototype-note').textContent, /Классический бой без стихийных множителей/);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});


test('magitech fork: every inherited profile key and appearance is namespaced without touching either classic profile', async () => {
  const names = ['class','classLevels','classConfigs','mode','difficulty','trophyRemaining','activeRun','history'];
  const sentinel = Object.fromEntries(names.flatMap(name => [[`raid:${name}`, `classic browser ${name}`], [`raid:tg:71001:${name}`, `classic account ${name}`]]));
  for (const account of [null, 71001]) {
    const b = await openMagitech({ saved: sentinel, start: false, ...(account ? { url: testerRaidUrl + '#raid_legacy_owner=71001', setup(w) { w.Telegram = { WebApp: localAccountSDK(account) }; } } : {}) });
    try {
      launchMagitechMech(b.dom.window.document, 'adventurer', 'air');
      const key = name => account ? magitechAccountKey(account, 'raid:' + name) : magitechKey('raid:' + name);
      b.raid.unlockClass('mage');
      assert.equal(b.raid.saveClassConfig('mage', b.raid.defaultClassConfig('mage')), true);
      b.raid.setSelectedClassId('mage');
      b.raid.state.trophyRemaining = 23;
      b.raid.state.board[0] = { type: 'skull', skull: Object.assign(b.raid.makeSkull(false, true, 4), { hp: 1, def: 0, atk: 0 }) };
      b.raid.collectIndices([0]);
      b.raid.damageHero(9999, false, true);
      b.raid.endEnemyTurn(); // Terminal checks belong to the original turn boundary.
      await until(() => b.raid.state.over && b.dom.window.localStorage.getItem(key('history')));
      for (const name of names) assert.notEqual(b.dom.window.localStorage.getItem(key(name)), null, name);
      assert.equal(b.dom.window.localStorage.getItem(key('appearance')), 'air');
      for (const [key, value] of Object.entries(sentinel)) assert.equal(b.dom.window.localStorage.getItem(key), value);
      assert.equal(JSON.parse(b.dom.window.localStorage.getItem(key('history'))).format, 'lunapark-raid-magitech-history');
      assert.deepEqual(b.errors, []);
    } finally { b.dom.window.close(); }
  }
});

test('magitech fork: original mech-level gates and frozen fighter configuration survive explicit continuation', async () => {
  let b = await openMagitech({ saved: { [magitechKey('raid:classLevels')]: JSON.stringify({ mage: 5, barbarian: 5 }) }, start: false });
  try {
    const info = b.raid.classEditorInfo('mage');
    assert.deepEqual([...info.pairSlots], [true,true,false,false]);
    assert.equal(info.replacementLimit, 4); assert.equal(info.canChangeRace, true);
    b.raid.setSelectedClassId('mage'); b.raid.newGame(71);
    const original = JSON.parse(JSON.stringify(b.raid.state.classConfig));
    const changed = JSON.parse(JSON.stringify(b.raid.getClassConfig('mage'))); changed.race = 'Orc';
    assert.equal(b.raid.saveClassConfig('mage', changed), true);
    assert.deepEqual(JSON.parse(JSON.stringify(b.raid.state.classConfig)), original);
    assert.equal(b.raid.clsRace(), 'Changeling'); assert.equal(b.raid.saveRun(), true);
    b = await reopenMagitech(b);
    b.dom.window.document.querySelector('#picker-resume').click();
    assert.equal(b.raid.clsRace(), 'Changeling');
    assert.deepEqual(JSON.parse(JSON.stringify(b.raid.state.classConfig)), original);
    assert.equal(Object.isFrozen(b.raid.state.classConfig), true);
    b.raid.newGame(71); assert.equal(b.raid.clsRace(), 'Orc');
    assert.equal(b.raid.classLevelOf('mage'), 5); assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech fork: redesigned reward glyphs, details and character view do not mutate or reroll equipment', async () => {
  const b = await openMagitech();
  try {
    const doc = b.dom.window.document;
    b.raid.state.hero.gold = 100; b.raid.checkGoldBox();
    const art = [...doc.querySelectorAll('button.shop-item .shop-icon .equipment-glyph')];
    assert.equal(art.length, 3);
    for (const node of art) {
      const isGeneratedEquipment = node.tagName === 'IMG' && node.classList.contains('equipment-art')
        && /miniapp_preview\/assets\/equipment\/(armour|helmet|accessory)_[0-4]\.webp$/.test(node.getAttribute('src') || '');
      const isWeapon = node.tagName === 'IMG' && /^techno-(rusted-blade|sabre|mace|hammer|axe|guard-blade)-v2$/.test(node.dataset.weaponArt) && node.dataset.weaponKey;
      const isShield = node.tagName === 'IMG' && node.classList.contains('shield-texture');
      assert.ok(node.tagName.toLowerCase() === 'svg' || isGeneratedEquipment || isWeapon || isShield, 'every shop offer uses a proper item visual');
    }
    const before = JSON.stringify(b.raid.state), details = doc.querySelector('.reward-details-toggle');
    assert.equal(details.getAttribute('aria-expanded'), 'false');
    details.click(); doc.querySelector('.shop-summary-toggle').click();
    assert.equal(b.dom.window.getComputedStyle(doc.querySelector('.shop-grid')).display, 'none');
    doc.querySelector('.shop-summary-toggle').click(); details.click();
    assert.equal(JSON.stringify(b.raid.state), before);
    doc.querySelector('button.shop-item').click();
    await until(() => !b.raid.state.pendingModal);
    b.raid.state.skills = ['freeze']; b.raid.state.skillCooldowns = { freeze: 0 }; b.raid.state.skillLevels = { freeze: 1 };
    b.raid.endEnemyTurn();
    assert.equal(doc.querySelectorAll('#skills .module-glyph').length, 1);
    assert.equal(doc.querySelector('#skills .skill-name').textContent, 'Мороз');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech gear progression: each slot advances through its light-to-heavy archetypes and stronger gear glows more', async () => {
  const b = await openMagitech();
  try {
    const progression = {
      weapon: [5, 0, 1, 2, 4, 3],
      helmet: [1, 4, 0, 3, 2],
      armour: [4, 0, 1, 2, 3],
      shield: [0, 1, 2, 3, 4],
      accessory: [0, 1, 2, 3, 4],
    };
    for (const [slot, order] of Object.entries(progression)) {
      const current = b.raid.state.equipment.find(item => item.slot === slot);
      b.raid.equipItem({ ...current, suffixIndex: order[0], prefixAnchor: -1, displayPrefix: -1, mods: { ...current.mods } });
      for (let stage = 0; stage < order.length + 2; stage++) {
        const next = b.raid.makeItem(slot);
        assert.equal(next.suffixIndex, order[Math.min(stage, order.length - 1)], `${slot} progression stage ${stage + 1}`);
        b.raid.equipItem(next);
      }
    }

    b.raid.state.hero.gold = 100; b.raid.checkGoldBox();
    const offerCard = b.dom.window.document.querySelector('.shop-item[data-gear-glow]');
    assert.ok(offerCard, 'shop offers carry their calculated glow tier');
    assert.equal(offerCard.querySelector('.shop-icon')?.dataset.gearGlow, offerCard.dataset.gearGlow);

    const accessory = b.raid.state.equipment.find(item => item.slot === 'accessory');
    b.raid.equipItem({ ...accessory, suffixIndex: 0, displayPrefix: 0, mods: { maxHp: 10 } });
    const panel = b.dom.window.document.createElement('div');
    b.raid.renderCharacterSummary(panel);
    const lowGlow = Number(panel.querySelector('.gear-card[data-slot="accessory"]')?.dataset.gearGlow);
    assert.equal(lowGlow, 1);
    b.raid.state.equipment.find(item => item.slot === 'accessory').mods.maxHp = 300;
    b.raid.renderCharacterSummary(panel);
    const highGlow = Number(panel.querySelector('.gear-card[data-slot="accessory"]')?.dataset.gearGlow);
    assert.equal(highGlow, 6, 'the glow reflects stronger equipped modifiers without adding saved fields');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech fork: transforming an enemy updates the portrait on its existing UID node without inventing a new effect', async () => {
  const b = await openMagitech();
  try {
    const doc = b.dom.window.document;
    const skull = Object.assign(b.raid.makeSkull(false, true, 4), { hp: 50, maxHp: 50, atk: 0, def: 0 });
    b.raid.state.board[0] = { type: 'skull', skull };
    b.raid.state.skills = ['exorcise']; b.raid.state.skillCooldowns = { exorcise: 0 }; b.raid.state.skillLevels = { exorcise: 1 };
    b.raid.endEnemyTurn();
    const uid = skull.uid, element = skull.element, image = doc.querySelector('.cell[data-idx="0"] img'), portrait = image.dataset.portrait;
    b.raid.activateSkill('exorcise');
    await until(() => !b.raid.state.resolving);
    assert.equal(skull.type, 0); assert.equal(skull.uid, uid);
    assert.equal(doc.querySelector('.cell[data-idx="0"] img'), image);
    assert.notEqual(image.dataset.portrait, portrait);
    assert.equal(skull.element, element); assert.equal(image.closest('.raid-orb').dataset.element, 'earth'); assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech fork: SDK Close checkpoints the unconfirmed reward and explicit Continue restores it without ending the run', async () => {
  const sentinel = { 'raid:activeRun': 'classic browser sentinel', 'raid:tg:701:activeRun': 'classic account sentinel' };
  let stub = raidTelegramStub();
  let b = await openMagitech({ saved: sentinel, url: telegramRaidUrl, setup(w) { w.Telegram = { WebApp: stub.tg }; } });
  const snapshot = raid => JSON.parse(JSON.stringify([raid.state.hero, raid.state.board, raid.state.equipment, raid.state.classConfig,
    raid.state.rngSeeds, raid.state.menuCandidates, raid.state.levelDraft, raid.state.scrollLeechLabel]));
  try {
    const doc = b.dom.window.document;
    b.raid.state.hero.xp = 100; b.raid.checkLevelUp();
    doc.querySelectorAll('.lv-card')[1].click(); doc.querySelectorAll('.lv-card')[0].click();
    const expected = snapshot(b.raid);
    doc.querySelector('#menu-btn').click();
    assert.equal(doc.querySelector('#menu-close').textContent, 'Закрыть Mini App');
    doc.querySelector('#menu-close').click();
    assert.equal(stub.calls.filter(call => call === 'close').length, 1);
    assert.deepEqual(snapshot(b.raid), expected); assert.equal(b.raid.state.over, false);
    const checkpoint = JSON.parse(b.dom.window.localStorage.getItem(magitechAccountKey(701, 'raid:activeRun')));
    assert.equal(checkpoint.format, 'lunapark-raid-magitech-run'); assert.equal(checkpoint.status, 'active');
    stub = raidTelegramStub();
    b = await reopenMagitech(b, { url: telegramRaidUrl, setup(w) { w.Telegram = { WebApp: stub.tg }; } });
    assert.equal(b.raid.state, null);
    b.dom.window.document.querySelector('#picker-resume').click();
    assert.equal(b.raid.state.pendingModal, 'level'); assert.equal(b.raid.state.turn, 0);
    assert.deepEqual(snapshot(b.raid), expected); assert.deepEqual([...b.raid.state.levelDraft], [1, 0]);
    for (const [key, value] of Object.entries(sentinel)) assert.equal(b.dom.window.localStorage.getItem(key), value);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech fork: a failed SDK exit checkpoint requires explicit discard and rejects stale or repeated confirmations', async () => {
  const stub = raidTelegramStub();
  const b = await openMagitech({ url: telegramRaidUrl, setup(w) { w.Telegram = { WebApp: stub.tg }; } });
  try {
    const { window } = b.dom, doc = window.document, original = window.Storage.prototype.setItem;
    let fail = true;
    window.Storage.prototype.setItem = function(key, value) {
      if (fail && key === magitechAccountKey(701, 'raid:activeRun')) throw new Error('quota');
      return original.call(this, key, value);
    };
    const openExit = () => { doc.querySelector('#menu-btn').click(); doc.querySelector('#menu-close').focus(); doc.querySelector('#menu-close').click(); };
    for (const cancel of ['button', 'back', 'escape']) {
      openExit(); assert.equal(doc.querySelector('#exit-modal').classList.contains('show'), true);
      assert.match(doc.querySelector('#exit-confirm-text').textContent, /не удалось сохранить/i);
      assert.equal(doc.activeElement.id, 'exit-cancel');
      if (cancel === 'button') doc.querySelector('#exit-cancel').click();
      else if (cancel === 'back') stub.back();
      else doc.querySelector('#exit-modal').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      assert.equal(doc.querySelector('#exit-modal').classList.contains('show'), false);
      assert.equal(doc.activeElement.id, 'menu-close'); assert.equal(stub.calls.includes('close'), false);
    }
    openExit(); fail = false; b.raid.newGame(2);
    doc.querySelector('#exit-confirm').click(); assert.equal(stub.calls.includes('close'), false);
    fail = true; openExit(); const before = JSON.stringify(b.raid.state);
    doc.querySelector('#exit-confirm').click(); doc.querySelector('#exit-confirm').click();
    assert.equal(stub.calls.filter(call => call === 'close').length, 1);
    assert.equal(JSON.stringify(b.raid.state), before); assert.equal(b.raid.state.over, false);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech fork: changing a valid SDK account blocks writes rather than overwriting either player or the classic trial', async () => {
  const sdk = localAccountSDK(71010), sentinel = { 'raid:activeRun': 'classic sentinel' };
  const b = await openMagitech({ saved: sentinel, url: testerRaidUrl, setup(w) { w.Telegram = { WebApp: sdk }; } });
  try {
    b.raid.saveRun();
    const otherKey = magitechAccountKey(71011, 'raid:activeRun');
    b.dom.window.localStorage.setItem(otherKey, 'other player sentinel');
    b.dom.window.dispatchEvent(new b.dom.window.StorageEvent('storage', { key: otherKey, newValue: 'other player sentinel' }));
    assert.equal(b.raid.saveStatus.state, 'saved');
    const before = raidStorage(b.dom.window);
    sdk.initDataUnsafe.user.id = 71011;
    assert.equal(b.raid.saveRun(), false);
    b.dom.window.document.querySelector('button[data-raid-region="fire"]').click();
    assert.deepEqual(raidStorage(b.dom.window), before);
    assert.match(b.dom.window.document.querySelector('#menu-profile-status').textContent, /смен|заново/);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

// Geometry + manually completed Web Animations for the GENERATED standalone.
// Real pixel/trajectory/touch checks additionally run in Chromium; jsdom does
// not lay out a grid or provide Element.animate by itself.
function orbAnimationHarness(window, { reduced = false, webAnimations = true } = {}) {
  const created = [], listeners = new Set();
  const media = { get matches() { return reduced; }, addEventListener(kind, fn) { listeners.add(fn); } };
  window.matchMedia = () => media;
  const nativeRect = window.Element.prototype.getBoundingClientRect;
  const rect = (x, y, width, height) => ({ x, y, left: x, top: y, right: x + width, bottom: y + height, width, height, toJSON() { return { x, y, width, height }; } });
  window.Element.prototype.getBoundingClientRect = function () {
    if (this.id === 'board' || this.id === 'board-fx') return rect(10, 10, 360, 360);
    const cell = this.matches('.cell') ? this : this.closest('.cell');
    if (cell) {
      const idx = Number(cell.dataset.idx), inset = this === cell ? 0 : 1.2;
      return rect(10 + idx % 6 * 60 + inset, 10 + Math.floor(idx / 6) * 60 + inset, 60 - inset * 2, 60 - inset * 2);
    }
    return nativeRect.call(this);
  };
  if (webAnimations) window.Element.prototype.animate = function (frames, options) {
    const animation = {
      target: this, frames: JSON.parse(JSON.stringify(frames)), options: { ...options }, playState: 'running', startTime: null,
      cancel() { if (this.playState === 'idle') return; this.playState = 'idle'; this.oncancel?.(); },
      finish() { if (this.playState !== 'running') return; this.playState = 'finished'; this.onfinish?.(); },
    };
    created.push(animation); return animation;
  };
  window.__orbTest = {
    created, finish() { for (const animation of [...created]) animation.finish(); },
    reduce(value) { reduced = value; for (const fn of listeners) fn({ matches: value }); },
  };
}
async function orbFixture(options = {}) {
  const b = await openMagitech({ start: false, setup(w) { options.setup?.(w); orbAnimationHarness(w, options); } });
  const doc = b.dom.window.document;
  doc.querySelector('.picker-card-btn:not(.locked)').click();
  if (options.region) {
    doc.querySelector('.mech-go-button').click();
    doc.querySelector(`button[data-raid-region="${options.region}"]`).click();
    doc.querySelector('#region-back-button').click();
  }
  b.raid.newGame(2718);
  return b;
}
function showOrbFixture(b, fill) {
  b.raid.state.board = Array.from({ length: 36 }, (_, idx) => {
    const cell = fill(idx);
    return cell;
  });
  b.raid.state.forceCoins = 1;
  assert.equal(b.raid.saveRun(), true); assert.equal(b.raid.resumeSavedRun(), true);
}
const orbAt = (b, slot) => b.dom.window.document.querySelector(`.cell[data-idx="${slot}"] > .raid-orb`);
const orbGameplay = b => JSON.stringify([b.raid.state.board, b.raid.state.hero, b.raid.state.rngSeeds, b.raid.state.arrivals, b.raid.state.rewardMenus, b.raid.state.menuCandidates, b.raid.state.turn, b.raid.state.chainCount]);

// No text labels are burnt into tiles. Accessible names/details are retained.
test('magitech orbs: every category is a circular animated glass orb; enemies show only numeric stats and countdown', async () => {
  const b = await orbFixture();
  try {
    const r = b.raid, doc = b.dom.window.document;
    const skull = Object.assign(r.makeSkull(false, true, 3), { atk: 0, hp: 24, maxHp: 24, countdown: 5 });
    showOrbFixture(b, idx => idx === 0 ? { type: 'skull', skull } : { type: ['sword', 'shield', 'potion', 'coin', 'arrow', 'chain', 'trophy'][idx % 7], ...(idx === 2 ? { mana: true } : {}) });
    const orbs = [...doc.querySelectorAll('.cell > .raid-orb')]; assert.equal(orbs.length, 36);
    assert.equal(b.dom.window.getComputedStyle(doc.querySelector('.board-wrap')).flexGrow, '0', 'log growth below the HUD must not recenter a falling board');
    for (const orb of orbs) {
      assert.equal(b.dom.window.getComputedStyle(orb).borderRadius, '50%');
      assert.ok(orb.querySelector('.orb-material')); assert.ok(orb.querySelector('.orb-ice svg'));
      assert.match(orb.dataset.state, /^(fire|gas|liquid|sand|solid|organic)$/);
      assert.doesNotMatch(orb.textContent, /[a-zа-яё]/iu, 'no Б/HP/type labels on the orb');
      assert.ok(orb.parentElement.getAttribute('aria-label'));
    }
    assert.equal(orbAt(b, 0).querySelector('.skull-badge').textContent, `0·${skull.def}·24`);
    assert.equal(orbAt(b, 0).querySelector('.orb-countdown').textContent, '5');
    assert.ok(doc.querySelector('.type-sword .orb-fog-wisp')); assert.ok(doc.querySelector('.type-arrow .orb-fog-wisp'));
    assert.equal(doc.querySelector('.orb-sigil'), null, 'elemental haze replaces the old corner badges');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech rollback #130: synthetic pointer events keep ordinary taps, special details and combat drags', async () => {
  const b = await orbFixture();
  try {
    const r = b.raid, w = b.dom.window, doc = w.document;
    const ordinary = Object.assign(r.makeSkull(false), { atk: 0, def: 2, hp: 24, maxHp: 24 });
    const special = Object.assign(r.makeSkull(false, true, 3), { atk: 3, def: 4, hp: 50, maxHp: 50, countdown: 5 });
    const boss = r.makeSkull(true);
    const phylactery = Object.assign(r.makeSkull(false, true, 32), { phylactery: true });
    showOrbFixture(b, i => i < 4 ? { type: 'skull', skull: [ordinary, special, boss, phylactery][i] } : { type: 'sword' });
    w.__orbTest.finish();
    const cell = i => doc.querySelector(`.cell[data-idx="${i}"]`);
    const gameplay = () => JSON.stringify([r.state.turn, r.state.hero, r.state.board, r.state.rngSeeds, r.state.chainCount]);
    const before = gameplay();
    const tap = (i, pointerType) => {
      raidPointer(w, cell(i), 'pointerdown', 1, { clientX: 30, clientY: 30, pointerType });
      raidPointer(w, w, 'pointerup', 1, { clientX: 30, clientY: 30, pointerType });
    };
    const close = () => { doc.querySelector('#modal-body > .btn').click(); assert.equal(r.state.pendingModal, null); };
    const badge = orbAt(b, 0).querySelector('.skull-badge');
    assert.equal(badge.textContent, '0·2·24');
    assert.equal(badge.querySelector('.skull-stat-line'), null, 'old text badge, not the reverted multi-node rail');
    for (const pointerType of ['touch', 'mouse']) for (let i = 0; i < 2; i++) {
      tap(0, pointerType);
      assert.equal(r.state.pendingModal, null);
      assert.deepEqual(Array.from(r.state.selected), []);
      assert.equal(gameplay(), before, 'ordinary taps spend no turn and do not alter the board or RNG');
    }
    tap(1, 'touch'); assert.equal(r.state.pendingModal, 'skull');
    assert.match(doc.querySelector('#modal-title').textContent, /ОСОБЫЙ/);
    assert.match(doc.querySelector('.skull-feat-stats').textContent, /Атака 3.*Броня 4.*HP 50.*5/); close();
    tap(2, 'touch'); assert.equal(r.state.pendingModal, 'skull');
    assert.match(doc.querySelector('#modal-title').textContent, /ТИТАН/); close();
    tap(3, 'touch'); assert.equal(r.state.pendingModal, 'skull');
    assert.match(doc.querySelector('#modal-title').textContent, /ФИЛАКТЕРИЙ/); close();
    assert.equal(gameplay(), before, 'reading details is free');
    r.setLanguage('en'); tap(1, 'mouse');
    assert.match(doc.querySelector('.skull-feat-stats').textContent, /Attack 3.*Armor 4.*HP 50.*5/); close();
    assert.equal(gameplay(), before);

    const weak = Object.assign(r.makeSkull(false), { atk: 0, def: 0, hp: 2, maxHp: 2, enteredTurn: -1 });
    showOrbFixture(b, i => i === 0 ? { type: 'skull', skull: weak } : { type: 'sword' });
    w.__orbTest.finish();
    const turn = r.state.turn, chains = r.state.chainCount;
    raidPointer(w, cell(0), 'pointerdown', 5, { clientX: 30, clientY: 30 });
    doc.elementFromPoint = () => cell(1); raidPointer(w, w, 'pointermove', 5, { clientX: 90, clientY: 30 });
    doc.elementFromPoint = () => cell(2); raidPointer(w, w, 'pointermove', 5, { clientX: 150, clientY: 30 });
    assert.deepEqual(Array.from(r.state.selected), [0, 1, 2]);
    raidPointer(w, w, 'pointerup', 5, { clientX: 150, clientY: 30 });
    await until(() => !r.state.resolving && r.state.turn === turn + 1);
    assert.equal(r.state.chainCount, chains + 1); assert.equal(r.state.pendingModal, null);
    assert.ok(r.state.skullsKilled > 0);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech level-up stat icons: all eight match their attributes in both languages without changing the draft or equipment', async () => {
  const b = await openMagitech();
  try {
    const r = b.raid, doc = b.dom.window.document;
    const names = {
      strength: ['Сила', 'Strength'], dexterity: ['Точность', 'Dexterity'],
      vitality: ['Живучесть', 'Vitality'], luck: ['Удача', 'Luck'],
      charisma: ['Все бонусы', 'All Bonus'], health: ['Здоровье', 'Health'],
      damage: ['Урон', 'Damage'], defense: ['Защита', 'Defense'],
    };
    // Check a recognizable part of each drawing, not only the data-stat-art label.
    const symbols = {
      strength: 'path[d^="M35 57 L35 39"]', dexterity: 'circle[cx="53"][cy="43"][r="22"]',
      vitality: 'path[d^="M56 64 C49 58"]', luck: 'path[d^="M55 43 C43 44"]',
      charisma: 'path[d="M56 19 L72 36 L56 59 L40 36Z"]', health: 'rect[x="32"][y="29"]',
      damage: 'path[d^="M38 57 L67 25"]', defense: 'path[d^="M56 19 L77 27"]',
    };
    r.newGame(2718); // A nonzero seed lets the real offer generator cover all eight stats.
    const stats = {};
    for (let i = 0; i < 512 && Object.keys(stats).length < 8; i++) {
      for (const opt of r.chooseLevelOptions()) if (typeof opt.effects === 'function') stats[opt.id] = opt;
    }
    assert.deepEqual(Object.keys(stats).sort(), Object.keys(names).sort(), 'all real level-up stats are covered');
    r.state.hero.xp = 100; r.checkLevelUp();
    const skills = Array.from(r.state.menuCandidates).filter(opt => typeof opt.effects !== 'function').slice(0, 2);
    assert.equal(skills.length, 2);
    const groups = [['strength', 'dexterity'], ['vitality', 'health'], ['charisma', 'damage'], ['luck', 'defense']];
    const artwork = new Set();
    const norm = svg => svg.outerHTML.replace(/rs\d+_/g, 'rsX_').replace(/data-stat-art="[^"]+"/, 'data-stat-art="x"');
    const snapshot = () => JSON.stringify([r.state.hero, r.state.skills, r.state.skillLevels, r.state.skillCooldowns, r.state.rngSeeds]);

    for (const ids of groups) {
      r.setLanguage('ru');
      r.state.menuCandidates = [...skills, ...ids.map(id => stats[id])];
      r.state.levelDraft = [];
      const before = snapshot();
      assert.equal(r.saveRun(), true);
      assert.equal(r.resumeSavedRun(), true);
      assert.equal(snapshot(), before, 'restoring the offer does not apply the draft');
      const icons = [];
      for (const [index, card] of [...doc.querySelectorAll('.lv-card.lv-stat')].entries()) {
        const id = ids[index], svg = card.querySelector('.lv-stat-icon > svg.stat-glyph');
        assert.ok(svg, `${id} has an inline stat icon`);
        assert.equal(svg.dataset.statArt, id);
        assert.equal(svg.getAttribute('aria-hidden'), 'true');
        assert.equal(svg.getAttribute('viewBox'), '0 0 112 84');
        assert.equal(card.querySelector('.lv-chip'), null, `${id} has no letter chip`);
        assert.equal(card.querySelector('.lv-name').textContent, `+ ${names[id][0]}`);
        assert.ok(card.querySelector('.lv-desc').textContent && card.querySelector('.lv-line').textContent);
        assert.ok(svg.querySelector(symbols[id]), `${id} contains the matching pictogram`);
        const slotStyle = b.dom.window.getComputedStyle(svg.parentElement);
        assert.equal(slotStyle.width, '40px'); assert.equal(slotStyle.height, '36px');
        const ownIds = new Set([...svg.querySelectorAll('[id]')].map(node => node.id));
        assert.ok(ownIds.size >= 6);
        for (const [, ref] of svg.outerHTML.matchAll(/url\(#([^)]*)\)/g)) assert.ok(ownIds.has(ref), `${id}: ${ref} resolves inside its own SVG`);
        const art = norm(svg); icons.push(art); artwork.add(art);
      }
      assert.equal(icons.length, 2);
      const allIds = [...doc.querySelectorAll('#modal .lv-card svg [id]')].map(node => node.id);
      assert.equal(new Set(allIds).size, allIds.length, 'stat and skill gradient IDs do not collide');
      r.setLanguage('en');
      const english = [...doc.querySelectorAll('.lv-card.lv-stat')];
      assert.equal(english.length, 2);
      english.forEach((card, index) => {
        assert.equal(card.querySelector('.lv-name').textContent, `+ ${names[ids[index]][1]}`);
        assert.equal(norm(card.querySelector('svg.stat-glyph')), icons[index], 'art does not depend on language');
      });
      assert.equal(snapshot(), before, 'language and icon rendering leave gameplay state alone');
    }
    assert.equal(artwork.size, 8, 'each attribute has its own drawing');

    // The last pair is Luck and Defense: select, deselect, reselect and switch
    // language before confirming, using the real saved/restored candidates.
    let cards = [...doc.querySelectorAll('.lv-card.lv-stat')];
    const before = snapshot(), oldStats = JSON.parse(JSON.stringify(r.state.hero.stats));
    assert.equal(doc.querySelector('.lv-confirm').disabled, true);
    cards[0].click(); cards[1].click();
    assert.equal(snapshot(), before, 'selecting icons does not apply stats');
    assert.equal(doc.querySelector('.lv-confirm').disabled, false);
    assert.ok([...doc.querySelectorAll('.lv-card.lv-skill')].every(card => card.disabled));
    cards[0].click();
    assert.equal(doc.querySelector('.lv-confirm').disabled, true);
    assert.ok([...doc.querySelectorAll('.lv-card.lv-skill')].every(card => !card.disabled));
    cards[0].click();
    r.setLanguage('ru');
    cards = [...doc.querySelectorAll('.lv-card.lv-stat')];
    assert.deepEqual(cards.map(card => card.getAttribute('aria-pressed')), ['true', 'true']);
    assert.equal(snapshot(), before);
    doc.querySelector('.lv-confirm').click();
    assert.equal(r.state.pendingModal, null);
    assert.deepEqual(JSON.parse(JSON.stringify(r.state.hero.stats)), { ...oldStats, luck: oldStats.luck + 1, defense: oldStats.defense + 1 });

    r.state.upgradeBar = 100; r.checkUpgradeBar();
    assert.equal(r.state.pendingModal, 'armor');
    const gear = [...doc.querySelectorAll('.lv-card.lv-stat')];
    assert.equal(gear.length, 4);
    for (const card of gear) {
      const chip = card.querySelector('.lv-chip');
      assert.ok(chip && (chip.querySelector('img') || chip.querySelector('svg')), 'equipment keeps its item icon');
      assert.equal(card.querySelector('.lv-stat-icon, .stat-glyph'), null);
      const style = b.dom.window.getComputedStyle(chip);
      assert.equal(style.width, '40px'); assert.equal(style.height, '36px');
    }
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech orbs: the real chain drops the SAME identical-looking nodes down actual vacancies, refilling only from above', async () => {
  const b = await orbFixture();
  try {
    showOrbFixture(b, idx => ({ type: [24, 30, 31].includes(idx) ? 'coin' : 'sword', ...(idx === 0 ? { broken: true, frozen: true } : {}) }));
    const r = b.raid, original = [orbAt(b, 0), orbAt(b, 6), orbAt(b, 1)], elements = original.map(n => n.dataset.element);
    const victims = [24, 30, 31].map(idx => orbAt(b, idx).dataset.orbId);
    [24, 30, 31].forEach(idx => r.tryExtendChain(idx)); r.resolveChain();
    assert.equal(b.dom.window.document.querySelectorAll('.primed').length, 3);
    assert.ok(b.dom.window.document.querySelector('#board-fx-canvas'), 'canvas FX layer mounts for primed chain surge');
    assert.equal(r.state.hero.gold, 0, 'anticipation does not pay rewards');
    await until(() => r.state.hero.gold === 6);
    assert.equal(orbAt(b, 12), original[0]); assert.equal(orbAt(b, 18), original[1]); assert.equal(orbAt(b, 7), original[2]);
    assert.deepEqual([orbAt(b, 12), orbAt(b, 18), orbAt(b, 7)].map(n => n.dataset.element), elements);
    assert.ok(orbAt(b, 12).classList.contains('frozen')); assert.ok(orbAt(b, 12).classList.contains('broken'));
    const fall = b.dom.window.__orbTest.created.find(a => a.target === original[0]);
    assert.match(fall.frames[0].transform, /^translate3d\(0,/);
    assert.ok(Math.abs(parseFloat(fall.frames[0].transform.split(',')[1]) + 120) < .001, 'preserve subpixel geometry, not an integer-only string');
    assert.equal(fall.frames.at(-1).transform, 'translate3d(0,0,0)');
    assert.equal(fall.frames.length, 2, 'single continuous compositor fall without mid-flight stalls');
    const refill = b.dom.window.__orbTest.created.find(a => a.target === orbAt(b, 0));
    assert.equal(refill.frames[0].transform, 'translate3d(0,-120px,0)', 'top refill tile enters with the stack above the board');
    assert.equal(refill.options.duration, 276, 'two-cell refill uses the matching gravity duration');
    assert.equal(refill.frames.length, 2);
    const lowerRefill = b.dom.window.__orbTest.created.find(a => a.target === orbAt(b, 6));
    assert.equal(lowerRefill.frames[0].transform, 'translate3d(0,-120px,0)', 'lower refill tile starts in the same rigid stack, not inside the board');
    assert.equal(lowerRefill.options.duration, 276, 'every refill tile falls the full stack height');
    assert.equal(orbAt(b, 0).dataset.motion, 'refill');
    for (const id of victims) {
      const burst = b.dom.window.document.querySelector(`.orb-burst[data-orb-id="${id}"]`);
      assert.ok(burst);
      assert.equal(burst.children.length, 1, 'lightweight 1-node DOM ghost; sparks/rings render on canvas');
    }
    const before = orbGameplay(b); b.dom.window.__orbTest.finish();
    assert.equal(orbGameplay(b), before, 'finishing all effects cannot pay a second reward or advance a turn');
    assert.equal(b.dom.window.document.querySelectorAll('.orb-burst,[data-motion],.cell.pop').length, 0);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech orbs: a lethal Kamikaze and its unselected blast victims burst; a surviving enemy keeps its UID image', async () => {
  const b = await orbFixture();
  try {
    const r = b.raid;
    const bomb = Object.assign(r.makeSkull(false, true, 10), { hp: 1, maxHp: 1, atk: 0, def: 0, enteredTurn: -1 });
    const survivor = Object.assign(r.makeSkull(false, false, 0), { hp: 99, maxHp: 99, atk: 0, def: 99, enteredTurn: -1 });
    showOrbFixture(b, idx => idx === 2 ? { type: 'skull', skull: bomb } : idx === 10 ? { type: 'skull', skull: survivor } : { type: idx < 2 ? 'sword' : 'potion' });
    const alive = orbAt(b, 10), img = alive.querySelector('img'), dying = orbAt(b, 2), dyingImg = dying.querySelector('img');
    const victims = [2, 3, 7, 8, 9].map(idx => orbAt(b, idx).dataset.orbId);
    [0, 1, 2].forEach(idx => r.tryExtendChain(idx)); r.resolveChain();
    await until(() => r.state.skullsKilled === 1);
    for (const id of victims) assert.ok(b.dom.window.document.querySelector(`.orb-burst[data-orb-id="${id}"]`), `burst ${id}`);
    assert.ok(alive.isConnected); assert.equal(alive.querySelector('img'), img);
    assert.equal(b.dom.window.getComputedStyle(dyingImg).width, '100%', 'a dying portrait must not revert to its intrinsic atlas size outside the hit socket');
    assert.equal(b.dom.window.getComputedStyle(dying.querySelector('.orb-core')).inset, '3% 2% 16%');
    assert.equal(b.dom.window.document.querySelector(`.orb-burst[data-orb-id="${alive.dataset.orbId}"]`), null);
    assert.equal(r.state.hero.hp, 50, 'on-kill blast is not the timeout HP penalty');
    b.dom.window.__orbTest.finish(); assert.equal(b.dom.window.document.querySelectorAll('.cell > .raid-orb').length, 36);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

// Fire is a state on an orb, not a permanent screen-blended layer. These
// tests drive real Flaming abilities/turns and the built DOM with controlled
// frame delivery, including the gap between ignition and the next paint.
test('magitech flame: pulse completion releases its layer while a genuinely burning tile stays marked', async () => {
  const b = await mobileRecoveryFixture();
  try {
    const w = b.dom.window, r = b.raid, h = w.__mobilePerf;
    const fire = Object.assign(r.makeSkull(false, true, 7), { hp: 1, maxHp: 1, atk: 3, def: 0, enteredTurn: -1 });
    showOrbFixture(b, i => i === 25 ? { type: 'skull', skull: fire } : { type: 'sword' });
    w.dispatchEvent(new w.Event('resize'));
    const orb = orbAt(b, 19), overlay = orb.querySelector('.orb-fire');
    r.applySpecialAbilities(); r.renderBoard();
    h.run(3, 16);
    assert.ok(orb.classList.contains('burned'));
    assert.ok(overlay.classList.contains('ignite-pop'), 'first ignition starts the pulse');
    const end = new w.Event('animationend', { bubbles: true });
    Object.defineProperty(end, 'animationName', { value: 'orb-ignite-pop' });
    overlay.dispatchEvent(end);
    assert.equal(overlay.classList.contains('ignite-pop'), false, 'completed pulses are not retained');
    assert.ok(orb.classList.contains('burned'), 'ending decoration does not extinguish gameplay');
    assert.equal(w.getComputedStyle(overlay).visibility, 'visible', 'the legitimate burn remains visible');
    r.state.board[25] = { type: 'sword' }; // Flaming has left; the normal fire tick still runs.
    r.endEnemyTurn();
    assert.equal(r.state.board[19].burn, false);
    assert.equal(orb.classList.contains('burned'), false);
    assert.equal(overlay.classList.contains('ignite-pop'), false);
    assert.equal(w.getComputedStyle(overlay).visibility, 'hidden');
    assert.equal(w.getComputedStyle(overlay).display, 'none', 'no invisible blended layer on mobile');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech flame: a delayed ignition cannot reappear after Flaming dies and its burning neighbour falls', async () => {
  const b = await mobileRecoveryFixture();
  try {
    const w = b.dom.window, r = b.raid, h = w.__mobilePerf, doc = w.document;
    const fire = Object.assign(r.makeSkull(false, true, 7), { hp: 1, maxHp: 1, atk: 1, def: 0, enteredTurn: -1 });
    showOrbFixture(b, i => i === 25 ? { type: 'skull', skull: fire } : { type: 'sword' });
    w.dispatchEvent(new w.Event('resize'));
    const fallingCell = r.state.board[19], fallingOrb = orbAt(b, 19), overlay = fallingOrb.querySelector('.orb-fire');
    r.applySpecialAbilities(); r.renderBoard(); // Queue the two-frame ignition but do not deliver frames yet.
    assert.equal(fallingCell.burn, 1);
    [18, 24, 25, 31].forEach(i => r.tryExtendChain(i)); r.resolveChain();
    h.advance(420); // Real chain settlement kills Flaming and compacts the board.
    assert.equal(r.state.skullsKilled, 1);
    const movedSlot = r.state.board.indexOf(fallingCell);
    assert.equal(movedSlot, 25);
    assert.equal(orbAt(b, movedSlot), fallingOrb, 'the same burning tile falls, not a fixed flame in the old socket');
    assert.equal(fallingOrb.dataset.motion, 'fall');
    assert.equal(fallingOrb.querySelector('.orb-fire'), overlay);
    assert.ok(fallingOrb.classList.contains('burned'), 'existing fire survives until its normal turn tick');
    h.advance(3000); // Let the enemy turn extinguish it before the delayed frames arrive.
    assert.equal(fallingCell.burn, false, 'killing the source prevents future ignitions, not the existing tick');
    h.run(4, 16);
    assert.equal(fallingOrb.classList.contains('burned'), false);
    assert.equal(overlay.classList.contains('ignite-pop'), false, 'stale rAF cannot resurrect an extinguished flame');
    assert.equal(w.getComputedStyle(overlay).visibility, 'hidden');
    assert.equal(w.getComputedStyle(overlay).display, 'none');
    assert.equal(doc.querySelectorAll('.raid-orb:not(.burned) .orb-fire.ignite-pop').length, 0);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech flame: repeated ignitions, movement resets and extinguishing never accumulate idle blend layers', async () => {
  const b = await mobileRecoveryFixture();
  try {
    const w = b.dom.window, r = b.raid, h = w.__mobilePerf, doc = w.document;
    showOrbFixture(b, () => ({ type: 'sword' }));
    w.dispatchEvent(new w.Event('resize'));
    for (const pos of [7, 10, 16, 19, 22, 28]) {
      const old = r.state.board[pos];
      r.state.board[pos] = { type: 'skull', skull: Object.assign(r.makeSkull(false, true, 7), { hp: 50, maxHp: 50, atk: 1, def: 0, enteredTurn: -1 }) };
      r.renderBoard(); r.applySpecialAbilities(); r.renderBoard();
      h.run(3, 16);
      const overlays = [...doc.querySelectorAll('#board .cell .orb-fire.ignite-pop')];
      assert.ok(overlays.length > 0, `ignition at ${pos}`);
      for (const overlay of overlays) {
        const end = new w.Event('animationend', { bubbles: true });
        Object.defineProperty(end, 'animationName', { value: 'orb-ignite-pop' });
        overlay.dispatchEvent(end);
      }
      assert.equal(doc.querySelectorAll('#board .cell .orb-fire.ignite-pop').length, 0, 'finished pulses are released');
      r.state.board[pos] = old; r.endEnemyTurn();
      h.run(3, 16);
      const clear = [...doc.querySelectorAll('#board .cell .raid-orb:not(.burned) .orb-fire')];
      assert.equal(clear.length, 36);
      assert.ok(clear.every(overlay => !overlay.classList.contains('ignite-pop')), `no residual pulse classes after ${pos}`);
      for (const overlay of [clear[0], clear[17], clear[35]]) {
        const style = w.getComputedStyle(overlay);
        assert.equal(style.visibility, 'hidden'); assert.equal(style.display, 'none');
      }
    }
    // A resize/reduced-motion reset between the two frames also invalidates
    // the old pulse without extinguishing the actual status.
    const cell = r.state.board[7]; cell.burn = 2; r.renderBoard();
    h.run(1, 16); w.dispatchEvent(new w.Event('resize')); h.run(3, 16);
    const orb = orbAt(b, 7), overlay = orb.querySelector('.orb-fire');
    assert.ok(orb.classList.contains('burned'));
    assert.equal(overlay.classList.contains('ignite-pop'), false, 'reset cancels queued decoration');
    assert.equal(w.getComputedStyle(overlay).visibility, 'visible');
    // If the same tile is extinguished and reignited between the two frames,
    // only the newest ignition may start a pulse.
    cell.burn = false; r.renderBoard(); cell.burn = 2; r.renderBoard();
    h.run(1, 16);
    cell.burn = false; r.renderBoard(); cell.burn = 3; r.renderBoard();
    h.run(1, 16);
    assert.equal(overlay.classList.contains('ignite-pop'), false, 'the previous burn cannot start the new pulse early');
    h.run(1, 16);
    assert.equal(overlay.classList.contains('ignite-pop'), true, 'the current burn still gets its own pulse');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech orbs: the existing Freeze and thaw animate ice on the same UID, without changing their gameplay rules', async () => {
  const b = await orbFixture();
  try {
    const r = b.raid, skull = Object.assign(r.makeSkull(false, false, 0), { hp: 50, maxHp: 50, atk: 0, enteredTurn: -1 });
    showOrbFixture(b, idx => idx === 8 ? { type: 'skull', skull } : { type: 'coin' });
    const orb = orbAt(b, 8), img = orb.querySelector('img');
    r.activateSkill('freeze'); assert.equal(orbAt(b, 8), orb); assert.ok(orb.classList.contains('frozen'));
    const freeze = b.dom.window.__orbTest.created.find(a => a.target === orb.querySelector('.orb-ice'));
    assert.equal(freeze.frames[0].opacity, 0); assert.equal(freeze.frames.at(-1).opacity, 1);
    r.tryExtendChain(8); assert.deepEqual(Array.from(r.state.selected), [8], 'frozen enemies remain chainable');
    r.state.selected = []; r.state.chainType = null;
    b.dom.window.__orbTest.finish(); r.endEnemyTurn();
    assert.equal(orbAt(b, 8), orb); assert.equal(orb.querySelector('img'), img); assert.equal(orb.classList.contains('frozen'), false);
    const thaw = b.dom.window.__orbTest.created.filter(a => a.target === orb.querySelector('.orb-ice')).at(-1);
    assert.equal(thaw.frames[0].opacity, 1); assert.equal(thaw.frames.at(-1).opacity, 0);
    const before = orbGameplay(b); b.dom.window.__orbTest.finish(); assert.equal(orbGameplay(b), before);
    assert.equal(r.state.turn, 1); assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech orbs: frozen resources remain unselectable, and Continue restores ice without replaying a freeze or changing sword palettes', async () => {
  let b = await orbFixture();
  try {
    showOrbFixture(b, idx => ({ type: idx === 0 ? 'coin' : 'sword', ...(idx === 0 ? { frozen: true } : {}) }));
    b.raid.tryExtendChain(0); assert.equal(b.raid.state.selected.length, 0);
    const looks = [...b.dom.window.document.querySelectorAll('.cell > .raid-orb')].map(n => n.dataset.element || null), before = orbGameplay(b);
    b.raid.saveRun(); b = await reopenMagitech(b, { setup: orbAnimationHarness }); b.dom.window.document.querySelector('#picker-resume').click();
    assert.equal(orbGameplay(b), before); assert.ok(orbAt(b, 0).classList.contains('frozen'));
    assert.deepEqual([...b.dom.window.document.querySelectorAll('.cell > .raid-orb')].map(n => n.dataset.element || null), looks);
    assert.equal(b.dom.window.__orbTest.created.length, 0, 'restore a settled picture, not old visual callbacks');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech orbs: resize, reduced-motion changes and restart cancel visual work, never game continuations or new-run nodes', async () => {
  const b = await orbFixture();
  try {
    showOrbFixture(b, idx => ({ type: [24, 30, 31].includes(idx) ? 'coin' : 'sword' }));
    b.raid.activateSkill('treasure');
    assert.ok(b.dom.window.document.querySelector('[data-motion]'));
    const before = orbGameplay(b); b.dom.window.dispatchEvent(new b.dom.window.Event('resize'));
    assert.equal(orbGameplay(b), before); assert.equal(b.dom.window.document.querySelectorAll('.orb-burst,[data-motion]').length, 0);
    assert.ok(b.dom.window.__orbTest.created.every(a => a.playState === 'idle'));
    b.dom.window.__orbTest.reduce(true); assert.equal(orbGameplay(b), before);
    b.dom.window.__orbTest.reduce(false);
    // The next fixture creates a second wave of effects while there is a run.
    b.raid.activateSkill('teleport'); const stale = [...b.dom.window.__orbTest.created].filter(a => a.playState === 'running');
    assert.ok(stale.length); b.raid.newGame(991);
    const fresh = orbAt(b, 0), state = orbGameplay(b);
    for (const animation of stale) animation.finish();
    assert.equal(orbAt(b, 0), fresh); assert.ok(fresh.isConnected); assert.equal(orbGameplay(b), state);
    assert.equal(b.dom.window.document.querySelectorAll('.orb-burst,[data-motion]').length, 0);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

for (const mode of ['reduced motion', 'no Web Animations']) test(`magitech orbs: ${mode} has no transient debris or invisible survivors and keeps normal reward/turn timing`, async () => {
  const b = await orbFixture({ reduced: mode === 'reduced motion', webAnimations: mode !== 'no Web Animations' });
  try {
    showOrbFixture(b, idx => ({ type: [24, 30, 31].includes(idx) ? 'coin' : 'sword' }));
    const survivor = orbAt(b, 0);
    [24, 30, 31].forEach(idx => b.raid.tryExtendChain(idx)); b.raid.resolveChain();
    await until(() => b.raid.state.turn === 1 && !b.raid.state.resolving);
    assert.equal(orbAt(b, 12), survivor); assert.equal(b.raid.state.hero.gold, 6); assert.equal(b.raid.state.chainCount, 1);
    assert.equal(b.dom.window.__orbTest.created.length, 0);
    assert.equal(b.dom.window.document.querySelectorAll('.orb-burst,[data-motion],.cell.pop').length, 0);
    assert.equal(b.dom.window.document.querySelectorAll('.cell > .raid-orb').length, 36);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech orbs: Continue during a fall preserves final positions/palettes and runs the pending enemy phase exactly once', async () => {
  let b = await orbFixture();
  try {
    showOrbFixture(b, idx => ({ type: [24, 30, 31].includes(idx) ? 'coin' : 'sword' }));
    [24, 30, 31].forEach(idx => b.raid.tryExtendChain(idx)); b.raid.resolveChain();
    await until(() => b.raid.state.hero.gold === 6);
    assert.ok(b.dom.window.document.querySelector('[data-motion]'));
    const before = orbGameplay(b), looks = [...b.dom.window.document.querySelectorAll('.cell > .raid-orb')].map(n => n.dataset.element || null);
    assert.equal(b.raid.saveRun(), true);
    b = await reopenMagitech(b, { setup: orbAnimationHarness });
    assert.equal(b.raid.state, null); b.dom.window.document.querySelector('#picker-resume').click();
    assert.equal(orbGameplay(b), before);
    assert.deepEqual([...b.dom.window.document.querySelectorAll('.cell > .raid-orb')].map(n => n.dataset.element || null), looks);
    assert.equal(b.dom.window.__orbTest.created.length, 0);
    await until(() => b.raid.state.turn === 1 && !b.raid.state.resolving);
    assert.equal(b.raid.state.hero.gold, 6); assert.equal(b.raid.state.chainCount, 1);
    assert.equal(b.dom.window.document.querySelectorAll('.cell > .raid-orb').length, 36);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});


test('magitech orbs: shuffle and an interrupted second move preserve every orb; stale callbacks cannot clear a newer motion', async () => {
  const b = await orbFixture();
  try {
    showOrbFixture(b, () => ({ type: 'sword' }));
    const r = b.raid, identities = new Map(r.state.board.map((cell, idx) => [cell, orbAt(b, idx)]));
    r.activateSkill('earthquake');
    r.state.board.forEach((cell, idx) => assert.equal(orbAt(b, idx), identities.get(cell)));
    const first = b.dom.window.__orbTest.created.filter(a => a.options.fill === 'both');
    assert.ok(first.length > 20); assert.ok(first.some(a => a.target.dataset.motion === 'shift'));
    const staleCallbacks = new Map(first.map(a => [a, a.onfinish]));
    r.state.skillCooldowns.earthquake = 0; r.activateSkill('earthquake');
    r.state.board.forEach((cell, idx) => assert.equal(orbAt(b, idx), identities.get(cell)));
    const newer = b.dom.window.__orbTest.created.filter(a => a.options.fill === 'both' && !first.includes(a));
    const next = newer.find(a => first.some(old => old.target === a.target));
    assert.ok(next); assert.equal(next.playState, 'running');
    const old = first.find(a => a.target === next.target); assert.equal(old.playState, 'idle');
    staleCallbacks.get(old)();
    assert.equal(next.playState, 'running'); assert.ok(next.target.dataset.motion); assert.ok(next.target.isConnected);
    const state = orbGameplay(b); b.dom.window.__orbTest.finish(); assert.equal(orbGameplay(b), state);
    assert.equal(b.dom.window.document.querySelectorAll('.orb-burst,[data-motion]').length, 0);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

// A shop offer and the currently worn item are different things. They share
// one item-aware renderer, not one universal image for the whole catalogue.
const weaponView = image => ({
  src: image.getAttribute('src'), art: image.dataset.weaponArt, key: image.dataset.weaponKey,
  finish: image.style.getPropertyValue('--weapon-finish'),
});
function assertWeaponAlpha(texture) {
  assert.match(texture, /^miniapp_preview\/assets\/raid_weapon_\d+\.webp(?:\?v=[0-9a-f]{12})?$/);
  const bytes = require('node:fs').readFileSync(require('node:path').join(root, texture.split('?')[0]));
  assert.equal(bytes.toString('ascii', 0, 4), 'RIFF'); assert.equal(bytes.toString('ascii', 8, 12), 'WEBP');
  assert.equal(bytes.toString('ascii', 12, 16), 'VP8X'); assert.ok(bytes[20] & 0x10, 'real alpha, not a painted background');
}
function showWeaponOffers(b, weapon) {
  const r = b.raid;
  r.state.pendingModal = 'gold'; r.state.menuCandidates = [weapon, r.makeItem('helmet'), r.makeItem('shield')];
  assert.equal(r.saveRun(), true); assert.equal(r.resumeSavedRun(), true);
}

test('magitech quiet art: an offer does not repaint worn swords; buying it updates the same images and Continue restores the bought weapon', async () => {
  let b = await orbFixture();
  try {
    let r = b.raid;
    showOrbFixture(b, idx => ({ type: 'sword', ...(idx === 1 ? { magicSword: true } : {}) }));
    const mace = Object.assign(r.makeItem('weapon'), { suffixIndex: 2, appearance: 37, name: 'Тяжёлая булава «Искра»' });
    showWeaponOffers(b, mace);
    let doc = b.dom.window.document;
    const worn = weaponView(orbAt(b, 0).querySelector('.weapon-texture'));
    const offered = weaponView(doc.querySelector('.shop-item[data-slot="weapon"] .weapon-texture'));
    assert.equal(worn.art, 'techno-guard-blade-v2'); assert.equal(offered.art, 'techno-mace-v2');
    assert.notEqual(worn.src, offered.src); assertWeaponAlpha(worn.src); assertWeaponAlpha(offered.src);
    const before = JSON.stringify(r.state), rng = JSON.stringify(r.state.rngSeeds);
    doc.querySelector('.reward-details-toggle').click(); doc.querySelector('.shop-summary-toggle').click();
    doc.querySelector('.shop-summary-toggle').click(); doc.querySelector('.reward-details-toggle').click();
    assert.equal(JSON.stringify(r.state), before, 'preview/details cannot equip an offered item');
    assert.deepEqual(weaponView(orbAt(b, 0).querySelector('.weapon-texture')), worn);
    const pending = JSON.stringify(r.state.menuCandidates), oldEquipment = JSON.stringify(r.state.equipment);
    // Continue BEFORE buying must keep the old worn image and the distinct offer.
    b = await reopenMagitech(b); r = b.raid; doc = b.dom.window.document;
    doc.querySelector('#picker-resume').click();
    assert.equal(JSON.stringify(r.state.menuCandidates), pending); assert.equal(JSON.stringify(r.state.equipment), oldEquipment);
    assert.equal(JSON.stringify(r.state.rngSeeds), rng);
    assert.deepEqual(weaponView(orbAt(b, 0).querySelector('.weapon-texture')), worn);
    assert.deepEqual(weaponView(doc.querySelector('.shop-item[data-slot="weapon"] .weapon-texture')), offered);
    const nodes = Array.from({ length: 36 }, (_, i) => ({ orb: orbAt(b, i), image: orbAt(b, i).querySelector('.weapon-texture'), fog: orbAt(b, i).querySelector('.orb-fog') }));
    const elements = nodes.map(n => n.orb.dataset.element), damage = r.state.hero.weaponDamage;
    assert.equal(elements.length, 36);
    doc.querySelector('.shop-item[data-slot="weapon"]').click();
    await until(() => !r.state.pendingModal && !r.state.resolving);
    assert.ok(r.state.hero.weaponDamage > damage); assert.equal(JSON.stringify(r.state.rngSeeds), rng, 'item art cannot add a purchase RNG draw');
    nodes.forEach(({ orb, image, fog }, idx) => {
      assert.equal(orbAt(b, idx), orb); assert.equal(orb.querySelector('.weapon-texture'), image); assert.equal(orb.querySelector('.orb-fog'), fog);
      assert.equal(orb.dataset.element, elements[idx]); assert.deepEqual(weaponView(image), offered);
      assert.equal(image.draggable, false); assert.equal(image.alt, ''); assert.equal(image.getAttribute('aria-hidden'), 'true');
    });
    assert.equal(orbAt(b, 1).querySelector('.orb-charge').textContent, '5');
    assert.equal(doc.querySelectorAll('.orb-burst,[data-motion],.primed').length, 0, 'buying gear is not a new orb or fall');
    const board = JSON.stringify(r.state.board), gear = JSON.stringify(r.state.equipment), palettes = JSON.parse(b.dom.window.localStorage.getItem(magitechKey('raid:activeRun'))).orbElements;
    b = await reopenMagitech(b); r = b.raid; doc = b.dom.window.document; doc.querySelector('#picker-resume').click();
    assert.equal(JSON.stringify(r.state.board), board); assert.equal(JSON.stringify(r.state.equipment), gear); assert.equal(JSON.stringify(r.state.rngSeeds), rng);
    assert.deepEqual(JSON.parse(b.dom.window.localStorage.getItem(magitechKey('raid:activeRun'))).orbElements, palettes);
    for (const image of doc.querySelectorAll('.type-sword .weapon-texture')) assert.deepEqual(weaponView(image), offered);
    assert.equal(doc.querySelectorAll('.cell > .raid-orb').length, 36); assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech quiet art: worn weapon upgrades and other-slot purchases preserve its model, finish, broken/frozen/magic overlays and RNG', async () => {
  const b = await orbFixture();
  try {
    const r = b.raid;
    const axe = Object.assign(r.makeItem('weapon'), { suffixIndex: 4, appearance: 73, name: 'Топор палача «Дозор»' });
    r.equipItem(axe);
    showOrbFixture(b, idx => ({ type: 'sword', ...(idx === 0 ? { broken: true, frozen: true } : idx === 1 ? { magicSword: true } : {}) }));
    r.state.pendingModal = 'armor'; r.state.menuCandidates = ['weapon','helmet','armour','shield'].map(slot => r.makeUpgradeOffer(slot));
    assert.equal(r.saveRun(), true); assert.equal(r.resumeSavedRun(), true);
    const doc = b.dom.window.document, image = orbAt(b, 0).querySelector('.weapon-texture'), art = weaponView(image);
    assert.equal(art.art, 'techno-axe-v2'); assertWeaponAlpha(art.src);
    assert.deepEqual(weaponView(doc.querySelector('.lv-card[data-slot="weapon"] .weapon-texture')), art);
    assert.deepEqual(weaponView(orbAt(b, 1).querySelector('.weapon-texture')), art);
    assert.equal(orbAt(b, 1).querySelector('.orb-charge').textContent, '5');
    assert.equal(b.dom.window.getComputedStyle(image).opacity, '0.45');
    for (const wisp of orbAt(b, 0).querySelectorAll('.orb-fog-wisp')) assert.equal(b.dom.window.getComputedStyle(wisp).animationPlayState, 'paused');
    assert.equal(r.canChainSelect(0), false);
    const before = JSON.stringify(r.state), rng = JSON.stringify(r.state.rngSeeds), original = orbAt(b, 0), fog = original.querySelector('.orb-fog');
    doc.querySelector('.reward-details-toggle').click(); doc.querySelector('.shop-summary-toggle').click();
    assert.equal(JSON.stringify(r.state), before); doc.querySelector('.shop-summary-toggle').click();
    const offer = r.state.menuCandidates.find(o => o.slot === 'weapon'), oldValue = r.state.equipment[0].mods[offer.key] || 0;
    doc.querySelector('.lv-card[data-slot="weapon"]').click(); await until(() => !r.state.pendingModal);
    assert.equal(r.state.equipment[0].mods[offer.key], oldValue + offer.value); assert.equal(r.state.equipment[0].appearance, 73);
    assert.equal(JSON.stringify(r.state.rngSeeds), rng); assert.equal(orbAt(b, 0), original); assert.equal(original.querySelector('.weapon-texture'), image); assert.equal(original.querySelector('.orb-fog'), fog);
    assert.deepEqual(weaponView(image), art); assert.ok(original.classList.contains('broken') && original.classList.contains('frozen'));
    // A real non-weapon purchase must not repaint the worn axe either.
    r.state.pendingModal = 'gold'; r.state.menuCandidates = ['helmet','shield','accessory'].map(slot => r.makeItem(slot));
    assert.equal(r.saveRun(), true); assert.equal(r.resumeSavedRun(), true);
    const current = orbAt(b, 1), currentImage = current.querySelector('.weapon-texture'), nextRng = JSON.stringify(r.state.rngSeeds);
    doc.querySelector('.shop-item[data-slot="helmet"]').click(); await until(() => !r.state.pendingModal);
    assert.equal(orbAt(b, 1), current); assert.equal(current.querySelector('.weapon-texture'), currentImage);
    assert.deepEqual(weaponView(currentImage), art); assert.equal(JSON.stringify(r.state.rngSeeds), nextRng);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech weapon catalogue: all six existing weapon names have distinct art; seven actual purchases update every sword in place, including a same-model finish change', async () => {
  const b = await orbFixture();
  try {
    const r = b.raid, doc = b.dom.window.document;
    showOrbFixture(b, () => ({ type: 'sword' }));
    const kinds = ['rusted-blade','sabre','mace','hammer','axe','guard-blade'];
    const names = ['Стальной клинок','Кривая сабля','Тяжёлая булава','Колючий молот','Топор палача','Клинок стражи'];
    const sources = new Set(); let last;
    for (let n = 0; n < 7; n++) {
      const kind = Math.min(n, 5), appearance = n === 6 ? 63 : 7 + n * 11;
      const item = Object.assign(r.makeItem('weapon'), { suffixIndex: kind, appearance, name: names[kind] + ' «Искра»' });
      showWeaponOffers(b, item);
      const offered = weaponView(doc.querySelector('.shop-item[data-slot="weapon"] .weapon-texture'));
      assert.equal(offered.art, 'techno-' + kinds[kind] + '-v2'); assertWeaponAlpha(offered.src);
      const nodes = [...doc.querySelectorAll('.cell.type-sword')].map(cell => cell.querySelector('.weapon-texture')).filter(Boolean), old = weaponView(nodes[0]);
      assert.equal(nodes.length, 36); assert.notEqual(offered.key, old.key);
      if (n === 6) { assert.equal(offered.src, last.src); assert.notEqual(offered.finish, last.finish); }
      const rng = JSON.stringify(r.state.rngSeeds), elements = [...doc.querySelectorAll('.cell > .raid-orb')].map(n => n.dataset.element);
      doc.querySelector('.shop-item[data-slot="weapon"]').click(); await until(() => !r.state.pendingModal && !r.state.resolving);
      assert.equal(JSON.stringify(r.state.rngSeeds), rng);
      nodes.forEach((image, idx) => { assert.equal(orbAt(b, idx).querySelector('.weapon-texture'), image); assert.deepEqual(weaponView(image), offered); assert.equal(orbAt(b, idx).dataset.element, elements[idx]); });
      assert.ok(orbAt(b, 0).parentElement.getAttribute('aria-label').includes(names[kind]));
      sources.add(offered.src); last = offered;
    }
    assert.equal(sources.size, 6, 'a mace/hammer/axe cannot all be the same blade texture');
    assert.equal(r.state.turn, 0); assert.equal(r.state.chainCount, 0); assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech #118: selected round shield uses cache-busted art in the shop, board and HUD', async () => {
  const b = await orbFixture();
  try {
    const w = b.dom.window, doc = w.document, r = b.raid;
    showOrbFixture(b, () => ({ type: 'shield' }));
    const offered = Object.assign(r.makeItem('shield'), { suffixIndex: 1, appearance: 170 });
    r.state.pendingModal = 'gold'; r.state.menuCandidates = [offered, r.makeItem('helmet'), r.makeItem('armour')];
    assert.equal(r.saveRun(), true); assert.equal(r.resumeSavedRun(), true);
    const build = doc.querySelector('meta[name="raid-build"]').content;
    const src = `miniapp_preview/assets/raid_shield_1.webp?v=${build}`;
    const choice = doc.querySelector('.shop-item[data-slot="shield"] .shield-texture');
    assert.ok(choice); assert.equal(choice.dataset.shieldArt, 'steel-buckler');
    assert.equal(choice.getAttribute('src'), src, 'shop bypasses the old cached bronze image');
    const images = Array.from({ length: 36 }, (_, idx) => orbAt(b, idx).querySelector('.shield-texture'));
    assert.ok(images.every(image => image && image.dataset.shieldArt !== 'steel-buckler'), 'viewing an offer does not equip it');
    const rng = JSON.stringify(r.state.rngSeeds), turn = r.state.turn;
    doc.querySelector('.shop-item[data-slot="shield"]').click();
    await until(() => !r.state.pendingModal && !r.state.resolving);
    assert.equal(JSON.stringify(r.state.rngSeeds), rng); assert.equal(r.state.turn, turn);
    images.forEach((image, idx) => {
      assert.equal(orbAt(b, idx).querySelector('.shield-texture'), image, 'buying updates the existing node');
      assert.equal(image.dataset.shieldArt, 'steel-buckler'); assert.equal(image.getAttribute('src'), src);
    });
    assert.equal(doc.querySelector('#hud-shield-art').getAttribute('src'), src);
    assert.equal(r.state.equipment.find(item => item.slot === 'shield').suffixIndex, 1);
    assert.equal(r.saveRun(), true); assert.equal(r.resumeSavedRun(), true);
    assert.equal(orbAt(b, 0).querySelector('.shield-texture').getAttribute('src'), src, 'Continue preserves the selected appearance');
    assert.equal(doc.querySelector('#hud-shield-art').getAttribute('src'), src);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech item motion: only coin/content has slow 3D rotation; frozen items pause, shop images stay static and keyed images survive repaint', async () => {
  const b = await orbFixture({ setup(w) { Object.defineProperty(w.navigator, 'hardwareConcurrency', { value: 8, configurable: true }); } });
  try {
    showOrbFixture(b, idx => ({ type: idx % 2 ? 'sword' : 'coin', ...(idx < 2 ? { frozen: true } : {}) }));
    const doc = b.dom.window.document, before = orbGameplay(b), nodes = [...doc.querySelectorAll('.cell > .raid-orb')];
    const images = nodes.map(n => n.querySelector('.weapon-texture,.coin-3d'));
    nodes.forEach((orb, idx) => {
      const core = orb.querySelector('.orb-core'), item = images[idx], motion = idx % 2 ? item.closest('.weapon-art') : item, style = b.dom.window.getComputedStyle(motion);
      assert.equal(b.dom.window.getComputedStyle(core).perspective, idx % 2 ? '' : '220px');
      assert.match(style.animation, idx % 2 ? /weapon-idle-sway 7\.2s ease-in-out infinite/ : /coin-axial-turn 4\.8s ease-in-out infinite/);
      assert.equal(b.dom.window.getComputedStyle(orb).transform, '');
      assert.equal(b.dom.window.getComputedStyle(orb).animation, '', 'glass itself does not rotate or pulse');
      if (idx < 2) assert.equal(style.animationPlayState, 'paused');
      if (idx % 2) assert.equal(item.draggable, false);
      else {
        assert.equal(item.getAttribute('aria-hidden'), 'true');
        assert.ok(item.classList.contains('coin-sway'), 'coin uses lightweight 2-layer 3D sway');
        assert.equal(item.querySelectorAll('.coin-face').length, 1);
        assert.equal(item.querySelectorAll('.coin-edge').length, 1);
        assert.equal(item.querySelectorAll('svg').length, 1);
        assert.equal(b.dom.window.getComputedStyle(item).transformStyle, 'preserve-3d');
      }
    });
    b.raid.tryExtendChain(3); b.raid.tryExtendChain(9); b.raid.tryExtendChain(15);
    nodes.forEach((orb, idx) => { assert.equal(orbAt(b, idx), orb); assert.equal(orb.querySelector('.weapon-texture,.coin-3d'), images[idx]); });
    b.raid.state.selected = []; b.raid.state.chainType = null;
    assert.equal(orbGameplay(b), before, 'painting/selection motion cannot pay rewards, draw RNG or add board fields');
    showWeaponOffers(b, b.raid.makeItem('weapon'));
    const offer = doc.querySelector('.shop-item[data-slot="weapon"] .weapon-texture'); assert.ok(offer);
    assert.equal(b.dom.window.getComputedStyle(offer).animation, '', 'readable static catalogue, same item model/finish as before');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech sound control: the existing checkbox is a keyboard-focusable popup switch without synthetic audio activation', async () => {
  let contexts = 0;
  const b = await openMagitech({ setup(w) { w.AudioContext = class { constructor() { contexts++; } }; } });
  try {
    const doc = b.dom.window.document, input = doc.querySelector('#sound-on');
    assert.equal(input.hidden, false); assert.equal(input.type, 'checkbox'); assert.equal(input.checked, true);
    assert.equal(input.getAttribute('aria-label'), 'Звуковые эффекты');
    doc.querySelector('#settings-btn').click();
    assert.ok(doc.querySelector('#game-settings').contains(input)); assert.equal(input.getAttribute('role'), 'switch');
    input.focus(); assert.equal(doc.activeElement, input);
    input.click(); assert.equal(input.checked, false);
    input.click(); assert.equal(input.checked, true);
    doc.querySelector('#settings-close').click();
    doc.dispatchEvent(new b.dom.window.Event('pointerdown')); doc.dispatchEvent(new b.dom.window.KeyboardEvent('keydown', { key: ' ' }));
    b.raid.tryExtendChain(0); b.raid.tryExtendChain(1); b.raid.tryExtendChain(2);
    assert.equal(contexts, 0, 'jsdom/synthetic inputs must not masquerade as a trusted user activation');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});


test('magitech material SFX: SDK deactivation silences current clips and drops new picks until activation, without replay or gameplay changes', async () => {
  const stub = raidTelegramStub(), played = [], paused = []; let unlock;
  const b = await openMagitech({ url: testerRaidUrl, setup(w) {
    w.Telegram = { WebApp: stub.tg };
    const listen = w.document.addEventListener.bind(w.document);
    w.document.addEventListener = (name, fn, options) => {
      if (name === 'pointerdown' && fn.name === 'unlockMaterialAudio') unlock = () => fn({ isTrusted: true });
      return listen(name, fn, options);
    };
    w.HTMLMediaElement.prototype.play = function () { if (this.id === 'raid-coin-taken') played.push(this); return Promise.resolve(); };
    w.HTMLMediaElement.prototype.pause = function () { if (this.id === 'raid-coin-taken') paused.push(this); };
  } });
  try {
    showOrbFixture(b, () => ({ type: 'coin' }));
    const before = orbGameplay(b); assert.equal(typeof unlock, 'function'); assert.equal(played.length, 0);
    unlock(); [0,1,2].forEach(i => b.raid.tryExtendChain(i)); assert.ok(played.length > 0);
    const playedBeforeDeactivate = played.length;
    stub.fire('deactivated'); assert.ok(paused.length >= 1, 'deactivation pauses and resets the active material clip');
    assert.equal(b.raid.state.selected.length, 0, 'a pause drops the half-built chain');
    // Пока приложение в хосте, ввод не принадлежит игре.
    b.raid.tryExtendChain(3); assert.equal(played.length, playedBeforeDeactivate);
    assert.equal(b.raid.state.selected.length, 0, 'input while paused cannot start a chain');
    stub.fire('activated'); assert.equal(played.length, playedBeforeDeactivate, 'returning to the host is silent, not a replay queue');
    b.raid.tryExtendChain(4); assert.ok(played.length > playedBeforeDeactivate, 'a fresh pick may sound after reactivation');
    assert.equal(orbGameplay(b), before, 'SFX/host lifecycle cannot award resources, move the turn or draw RNG');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech material SFX: potion chains play bottle open on first tile and bottle clink on chain commit', async () => {
  const stub = raidTelegramStub(), played = [], paused = []; let unlock;
  const b = await openMagitech({ url: testerRaidUrl, setup(w) {
    w.Telegram = { WebApp: stub.tg };
    const listen = w.document.addEventListener.bind(w.document);
    w.document.addEventListener = (name, fn, options) => {
      if (name === 'pointerdown' && fn.name === 'unlockMaterialAudio') unlock = () => fn({ isTrusted: true });
      return listen(name, fn, options);
    };
    w.HTMLMediaElement.prototype.play = function () {
      if (this.id === 'raid-bottle-clink' || this.id === 'raid-bottle-open') played.push(this.id);
      return Promise.resolve();
    };
    w.HTMLMediaElement.prototype.pause = function () {
      if (this.id === 'raid-bottle-clink' || this.id === 'raid-bottle-open') paused.push(this.id);
    };
  } });
  try {
    const doc = b.dom.window.document;
    assert.match(doc.querySelector('#raid-bottle-clink').getAttribute('src'), /^miniapp_preview\/assets\/clinkbottle\.mp3\?v=[a-f0-9]{12}$/);
    assert.match(doc.querySelector('#raid-bottle-open').getAttribute('src'), /^miniapp_preview\/assets\/openbottle\.mp3\?v=[a-f0-9]{12}$/);
    showOrbFixture(b, () => ({ type: 'potion' }));
    unlock();
    [0, 1, 2].forEach(i => b.raid.tryExtendChain(i));
    assert.deepEqual(played, ['raid-bottle-open'], 'first potion tile plays openbottle once per chain');
    b.raid.resolveChain();
    assert.deepEqual(played, ['raid-bottle-open', 'raid-bottle-clink'], 'committed potion chain plays clinkbottle');
    paused.length = 0;
    stub.fire('deactivated');
    assert.ok(paused.includes('raid-bottle-clink') && paused.includes('raid-bottle-open'), 'deactivation stops both potion clips');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech material SFX: shield chains play trimmed firstshield on first tile and sborshield on chain commit', async () => {
  const stub = raidTelegramStub(), played = [], paused = []; let unlock;
  const b = await openMagitech({ url: testerRaidUrl, setup(w) {
    w.Telegram = { WebApp: stub.tg };
    const listen = w.document.addEventListener.bind(w.document);
    w.document.addEventListener = (name, fn, options) => {
      if (name === 'pointerdown' && fn.name === 'unlockMaterialAudio') unlock = () => fn({ isTrusted: true });
      return listen(name, fn, options);
    };
    w.HTMLMediaElement.prototype.play = function () {
      if (this.id === 'raid-shield-first' || this.id === 'raid-shield-collect') played.push(this.id);
      return Promise.resolve();
    };
    w.HTMLMediaElement.prototype.pause = function () {
      if (this.id === 'raid-shield-first' || this.id === 'raid-shield-collect') paused.push(this.id);
    };
  } });
  try {
    const doc = b.dom.window.document;
    assert.match(doc.querySelector('#raid-shield-first').getAttribute('src'), /^miniapp_preview\/assets\/firstshield\.mp3\?v=[a-f0-9]{12}$/);
    assert.match(doc.querySelector('#raid-shield-collect').getAttribute('src'), /^miniapp_preview\/assets\/sborshield\.mp3\?v=[a-f0-9]{12}$/);
    showOrbFixture(b, () => ({ type: 'shield' }));
    unlock();
    [0, 1, 2].forEach(i => b.raid.tryExtendChain(i));
    assert.deepEqual(played, ['raid-shield-first'], 'first shield tile plays firstshield once per chain');
    b.raid.resolveChain();
    assert.deepEqual(played, ['raid-shield-first', 'raid-shield-collect'], 'committed shield chain plays sborshield');
    paused.length = 0;
    stub.fire('deactivated');
    assert.ok(paused.includes('raid-shield-first') && paused.includes('raid-shield-collect'), 'deactivation stops both shield clips');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech material SFX: resource-collecting skills play chain activation clips for shields, potions and coins', async () => {
  const stub = raidTelegramStub(), played = []; let unlock;
  const b = await openMagitech({ url: testerRaidUrl, setup(w) {
    w.Telegram = { WebApp: stub.tg };
    const listen = w.document.addEventListener.bind(w.document);
    w.document.addEventListener = (name, fn, options) => {
      if (name === 'pointerdown' && fn.name === 'unlockMaterialAudio') unlock = () => fn({ isTrusted: true });
      return listen(name, fn, options);
    };
    w.HTMLMediaElement.prototype.play = function () {
      if (['raid-shield-collect', 'raid-bottle-clink', 'raid-coin-drop'].includes(this.id)) played.push(this.id);
      return Promise.resolve();
    };
  } });
  try {
    const r = b.raid;
    unlock();
    for (const [skillId, tileType, expectedClip] of [
      ['repair', 'shield', 'raid-shield-collect'],
      ['heal', 'potion', 'raid-bottle-clink'],
      ['elixir', 'potion', 'raid-bottle-clink'],
      ['treasure', 'coin', 'raid-coin-drop'],
    ]) {
      played.length = 0;
      r.state.skills = [skillId]; r.state.skillCooldowns = {}; r.state.pendingModal = null; r.state.resolving = false;
      showOrbFixture(b, i => i === 0 ? { type: tileType } : { type: 'sword' });
      r.activateSkill(skillId);
      assert.deepEqual(played, [expectedClip], `${skillId} plays ${expectedClip}`);
    }
    played.length = 0;
    r.state.skills = ['shock']; r.state.skillCooldowns = {}; r.state.pendingModal = null; r.state.resolving = false; r.state.shockCombo = 0; r.state.aweCombo = 0;
    showOrbFixture(b, i => i === 0 ? { type: 'shield' } : i === 1 ? { type: 'coin' } : { type: 'sword' });
    r.activateSkill('shock');
    assert.ok(played.includes('raid-shield-collect') && played.includes('raid-coin-drop'), 'shock plays shield and coin chain clips');
    played.length = 0;
    r.state.skills = ['awe']; r.state.skillCooldowns = {}; r.state.pendingModal = null; r.state.resolving = false; r.state.shockCombo = 0; r.state.aweCombo = 0;
    showOrbFixture(b, i => i === 18 ? { type: 'shield' } : i === 19 ? { type: 'potion' } : { type: 'sword' });
    r.activateSkill('awe');
    assert.ok(played.includes('raid-shield-collect') && played.includes('raid-bottle-clink'), 'awe plays shield and potion chain clips');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech battle console HUD: shows full mech, synced weapon/shield art with overlaid stats, vertical tubes, hides log, and renames enchant to Апгрейд', async () => {
  const b = await openMagitech();
  try {
    const doc = b.dom.window.document, r = b.raid;
    assert.equal(doc.querySelector('#log').hidden, true, 'battle log is hidden');
    assert.deepEqual([...doc.querySelectorAll('.hud-console > div')].map(n => n.id || n.className), ['hud-weapon', 'hud-hp', 'hud-armor', 'hud-tubes-zone'], 'HUD order is Weapon -> Mech -> Shield -> Tubes');
    assert.ok(doc.querySelector('.board-foot #hud-trophy'), 'trophy badge lives in board-foot without overlapping HUD tubes');
    assert.ok(doc.querySelector('#hud-gold .hud-coin-3d'), 'spinning 3D coin sits directly above the gold stack column');
    assert.ok(doc.querySelector('#hud-upgrade-icon svg[data-skill-art="enchant"]'), 'upgrade tube uses the enchant skill medallion icon');
    assert.equal(doc.querySelector('#hud-mech-art').getAttribute('src'), `miniapp_preview/assets/mech_${r.state.classId}.webp`);
    assert.match(doc.querySelector('#hud-mech-name').textContent, /Ур\. 1/);
    assert.match(doc.querySelector('#hud-weapon-art').getAttribute('src'), /^miniapp_preview\/assets\/raid_weapon_\d\.webp$/);
    assert.equal(doc.querySelector('#hud-weapon-glint').dataset.weaponArt, doc.querySelector('#hud-weapon-art').dataset.weaponArt, 'GPU weapon glint mask matches equipped weapon art');
    assert.ok(doc.querySelector('#hud-weapon-glint').getAttribute('style').includes('--weapon-mask:url('), 'GPU weapon glint receives silhouette mask');
    assert.match(doc.querySelector('#hud-shield-art').getAttribute('src'), /miniapp_preview\/assets\/raid_shield_\d\.webp/);
    assert.equal(doc.querySelector('#hud-weapon-val').textContent, String(r.state.hero.weaponDamage));
    assert.match(doc.querySelector('#hud-weapon-base').textContent, /\+\d+ база/);
    assert.match(doc.querySelector('#armor-text').textContent, /\d+ \/ \d+/);
    assert.match(doc.querySelector('#hp-bar').style.height, /%$/);
    assert.match(doc.querySelector('#xp-bar').style.height, /%$/);
    assert.match(doc.querySelector('#upgrade-bar').style.height, /%$/);
    assert.match(doc.querySelector('#gold-bar').style.height, /%$/);
    // Switching weapon/shield updates the HUD art, wide-weapon fit, and triggers gear-swap pulse.
    const weaponItem = r.state.equipment.find(e => e.slot === 'weapon');
    const shieldItem = r.state.equipment.find(e => e.slot === 'shield');
    r.equipItem({ ...weaponItem, suffixIndex: 3, appearance: 14 });
    r.equipItem({ ...shieldItem, suffixIndex: 2, appearance: 162 });
    // Skill enchant is renamed to "Апгрейд" and triggers renderHUD/renderSkills on cast.
    r.state.skills = ['enchant']; r.state.skillCooldowns = {}; r.state.pendingModal = null; r.state.resolving = false;
    r.activateSkill('enchant');
    assert.equal(doc.querySelector('#hud-weapon-stage').dataset.weaponWide, '1', 'hammer/axe/mace flagged as wide weapon');
    assert.equal(doc.querySelector('#hud-weapon-glint').dataset.weaponArt, 'techno-hammer-v2');
    assert.equal(doc.querySelector('#hud-shield-art').getAttribute('src'), 'miniapp_preview/assets/raid_shield_2.webp');
    assert.equal(doc.querySelector('[data-skill-id="enchant"] .skill-name').textContent, 'Апгрейд');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

// Compact controls and immutable per-run scenery, exercised on the built page.
test('magitech compact header: settings replace sound without a fourth action; help and confirmed restart still work from the menu', async () => {
  const b = await openMagitech();
  try {
    const doc = b.dom.window.document, before = JSON.stringify(b.raid.state);
    assert.deepEqual([...doc.querySelectorAll('.brand-actions > *')].map(n => n.id), ['settings-btn', 'stats-btn', 'menu-btn']);
    assert.equal(doc.querySelector('.skills-head .run-actions'), null);
    assert.equal(doc.querySelector('.shell .raid-run-heading'), null);
    assert.equal(doc.querySelector('.shell #help'), null); assert.equal(doc.querySelector('.shell #restart'), null);
    assert.equal(doc.querySelectorAll('#menu-modal button[data-raid-region]').length, 0);
    assert.equal(doc.querySelectorAll('.skill').length, 4);
    doc.querySelector('#stats-btn').click(); assert.equal(b.raid.state.pendingModal, 'stats');
    doc.querySelector('#modal-body .btn').click();
    doc.querySelector('#menu-btn').click(); doc.querySelector('#menu-help').click();
    assert.ok(doc.querySelector('#beginner-guide').classList.contains('show'));
    doc.querySelector('#guide-close').click(); assert.equal(doc.activeElement.id, 'menu-help');
    assert.equal(JSON.stringify(b.raid.state), before);
    doc.querySelector('#menu-btn').click(); doc.querySelector('#menu-restart').click();
    assert.ok(doc.querySelector('#restart-modal').classList.contains('show'));
    doc.querySelector('#restart-cancel').click(); assert.equal(JSON.stringify(b.raid.state), before);
    doc.querySelector('#menu-restart').click(); doc.querySelector('#restart-confirm').click();
    assert.equal(b.raid.state.turn, 0); assert.equal(b.raid.state.over, false);
    assert.equal(doc.querySelector('#restart-modal').classList.contains('show'), false);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech location: hidden controls cannot change a run; next-run previews do not repaint its shell or existing orbs', async () => {
  const b = await openMagitech({ start: false });
  try {
    const doc = b.dom.window.document;
    launchMagitechMech(doc, 'adventurer', 'fire');
    const state = b.raid.state, before = JSON.stringify(state), orbs = [...doc.querySelectorAll('.raid-orb')];
    const saved = b.dom.window.localStorage.getItem(magitechKey('raid:activeRun'));
    assert.equal(doc.documentElement.dataset.raidRegion, 'fire');
    doc.querySelector('button[data-raid-region="water"]').click();
    assert.equal(doc.documentElement.dataset.raidRegion, 'fire');
    assert.equal(b.dom.window.localStorage.getItem(magitechKey('raid:appearance')), 'fire');
    assert.equal(b.dom.window.localStorage.getItem(magitechKey('raid:activeRun')), saved);
    doc.querySelector('#menu-btn').click(); doc.querySelector('#menu-classes').click();
    doc.querySelector('.picker-card-btn[data-class-id="adventurer"]').click(); doc.querySelector('.mech-go-button').click();
    const checkpoint = b.dom.window.localStorage.getItem(magitechKey('raid:activeRun'));
    for (const region of ['water', 'earth', 'air']) {
      doc.querySelector(`button[data-raid-region="${region}"]`).click();
      assert.equal(doc.querySelector('#class-picker').dataset.raidRegion, region);
      assert.equal(doc.documentElement.dataset.raidRegion, 'fire');
      assert.equal(doc.querySelector('.brand [data-raid-region-title]').textContent, 'Пылающая кузня');
      assert.equal(doc.querySelector('.raid-menu-location').textContent, 'Пылающая кузня');
      assert.equal(b.raid.state, state); assert.equal(JSON.stringify(state), before);
      assert.deepEqual([...doc.querySelectorAll('.raid-orb')], orbs);
      assert.equal(b.dom.window.localStorage.getItem(magitechKey('raid:activeRun')), checkpoint);
    }
    doc.querySelector('#picker-resume').click();
    assert.equal(doc.documentElement.dataset.raidRegion, 'fire');
    assert.equal(b.raid.saveRun(), true);
    assert.equal(JSON.parse(b.dom.window.localStorage.getItem(magitechKey('raid:activeRun'))).region, 'fire');
    // Only a confirmed replacement starts the selected next location.
    doc.querySelector('#menu-btn').click(); doc.querySelector('#menu-classes').click();
    doc.querySelector('.picker-card-btn[data-class-id="adventurer"]').click(); doc.querySelector('.mech-go-button').click();
    doc.querySelector('button[data-raid-region="air"]').click(); doc.querySelector('#region-emblem-launch').click();
    assert.ok(doc.querySelector('#restart-modal').classList.contains('show'));
    doc.querySelector('button[data-raid-region="water"]').dispatchEvent(new b.dom.window.MouseEvent('click', { bubbles: true }));
    assert.equal(doc.querySelector('#class-picker').dataset.raidRegion, 'air', 'a pending confirmation rejects stale location events');
    doc.querySelector('#restart-cancel').click();
    assert.equal(b.raid.state, state); assert.equal(doc.documentElement.dataset.raidRegion, 'fire');
    doc.querySelector('#region-emblem-launch').click(); doc.querySelector('#restart-confirm').click();
    assert.notEqual(b.raid.state, state); assert.equal(doc.documentElement.dataset.raidRegion, 'air');
    assert.equal(JSON.parse(b.dom.window.localStorage.getItem(magitechKey('raid:activeRun'))).region, 'air');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

for (const sdk of [false, true]) test(`magitech location: ${sdk ? 'SDK Close' : 'browser reload'} and Continue restore the saved location, not the latest preview, without rerolling rewards`, async () => {
  const stub = raidTelegramStub();
  const host = sdk ? { url: telegramRaidUrl, setup(w) { w.Telegram = { WebApp: stub.tg }; } } : {};
  const key = name => sdk ? magitechAccountKey(701, 'raid:' + name) : magitechKey('raid:' + name);
  const sentinel = { 'raid:activeRun': 'classic browser', 'raid:tg:701:activeRun': 'classic account' };
  let b = await openMagitech({ ...host, saved: sentinel, start: false });
  try {
    let doc = b.dom.window.document;
    launchMagitechMech(doc, 'adventurer', 'water');
    doc.querySelector('#menu-btn').click(); doc.querySelector('#menu-classes').click();
    doc.querySelector('.picker-card-btn[data-class-id="adventurer"]').click(); doc.querySelector('.mech-go-button').click();
    doc.querySelector('button[data-raid-region="air"]').click(); doc.querySelector('#region-back-button').click(); doc.querySelector('#picker-resume').click();
    b.raid.state.hero.xp = 100; b.raid.checkLevelUp(); doc.querySelectorAll('.lv-card')[1].click();
    b.raid.saveRun(); const checkpoint = JSON.parse(b.dom.window.localStorage.getItem(key('activeRun')));
    assert.equal(checkpoint.region, 'water');
    assert.equal(b.dom.window.localStorage.getItem(key('appearance')), 'air');
    if (sdk) { doc.querySelector('#menu-btn').click(); doc.querySelector('#menu-close').click(); assert.ok(stub.calls.includes('close')); }
    b = await reopenMagitech(b, host); doc = b.dom.window.document;
    assert.equal(b.raid.state, null);
    doc.querySelector('button[data-raid-region="earth"]').click();
    assert.equal(JSON.parse(b.dom.window.localStorage.getItem(key('activeRun'))).region, 'water');
    doc.querySelector('#picker-resume').click();
    assert.equal(doc.documentElement.dataset.raidRegion, 'water');
    assert.equal(doc.querySelector('.brand [data-raid-region-title]').textContent, 'Затопленный храм');
    const restored = JSON.parse(b.dom.window.localStorage.getItem(key('activeRun')));
    for (const name of ['state', 'rng', 'combat', 'menu', 'results', 'arrivals', 'next', 'orbElements']) assert.deepEqual(restored[name], checkpoint[name], name);
    assert.equal(b.raid.state.pendingModal, 'level'); assert.deepEqual([...b.raid.state.levelDraft], [1]);
    assert.equal(b.raid.state.over, false);
    for (const [name, value] of Object.entries(sentinel)) assert.equal(b.dom.window.localStorage.getItem(name), value);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech location: a released v1 fallback survives a different preview and closing before Continue, without silently rewriting the old save', async () => {
  let b = await openMagitech({ start: false });
  try {
    let doc = b.dom.window.document;
    launchMagitechMech(doc, 'adventurer', 'water');
    b.raid.saveRun(); const saved = raidStorage(b.dom.window), old = releasedMagitechCheckpoint(JSON.parse(saved[magitechKey('raid:activeRun')]));
    delete old.region; saved[magitechKey('raid:activeRun')] = JSON.stringify(old);
    b.dom.window.close(); b = await openMagitech({ saved, start: false }); doc = b.dom.window.document;
    doc.querySelector('button[data-raid-region="fire"]').click(); b.raid.savedRunInfo(); b.raid.savedRunInfo();
    assert.equal(b.dom.window.localStorage.getItem(magitechKey('raid:activeRun')), saved[magitechKey('raid:activeRun')]);
    assert.equal(b.dom.window.localStorage.getItem(magitechKey('raid:appearance')), 'water', 'an unpinned legacy fallback cannot be overwritten by a next-run preview');
    b = await reopenMagitech(b); doc = b.dom.window.document;
    assert.equal(doc.querySelector('#class-picker').dataset.raidRegion, 'water');
    doc.querySelector('.picker-card-btn[data-class-id="adventurer"]').click(); doc.querySelector('.mech-go-button').click();
    doc.querySelector('button[data-raid-region="air"]').click(); doc.querySelector('#region-back-button').click(); doc.querySelector('#picker-resume').click();
    assert.equal(doc.documentElement.dataset.raidRegion, 'water');
    const restored = JSON.parse(b.dom.window.localStorage.getItem(magitechKey('raid:activeRun')));
    assert.equal(restored.region, 'water'); assert.equal(b.dom.window.localStorage.getItem(magitechKey('raid:appearance')), 'air');
    for (const name of ['state', 'rng', 'menu', 'results', 'arrivals', 'next', 'orbElements']) assert.deepEqual(restored[name], old[name], name);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});


test('magitech clear tiles: every idle category is transparent; only the selected path gets material and undo removes it immediately', async () => {
  const b = await orbFixture();
  try {
    const r = b.raid, doc = b.dom.window.document, style = node => b.dom.window.getComputedStyle(node);
    const skull = Object.assign(r.makeSkull(false, true, 3), { hp: 50, maxHp: 50, atk: 0 });
    const resources = { 1: 'shield', 2: 'potion', 3: 'coin', 4: 'arrow', 5: 'trophy', 35: 'chain' };
    showOrbFixture(b, idx => idx === 0 ? { type: 'skull', skull } : { type: resources[idx] || 'sword' });
    const nodes = [...doc.querySelectorAll('.cell > .raid-orb')];
    assert.equal(nodes.length, 36);
    assert.deepEqual([...new Set(nodes.map(n => n.dataset.type))].sort(), ['arrow','chain','coin','potion','shield','skull','sword','trophy']);
    for (const orb of nodes) {
      assert.ok(['', 'none'].includes(style(orb).backgroundImage), 'jsdom may serialize background:none as an empty image');
      assert.equal(style(orb).backgroundColor, 'rgba(0, 0, 0, 0)');
      assert.equal(style(orb.querySelector('.orb-material')).opacity, '0');
      assert.equal(style(orb.querySelector('.orb-material')).animationPlayState, 'paused');
    }
    const board = JSON.stringify(r.state.board), rng = JSON.stringify(r.state.rngSeeds), equipment = JSON.stringify(r.state.equipment);
    r.tryExtendChain(6); r.tryExtendChain(7); r.tryExtendChain(8);
    assert.deepEqual(Array.from(r.state.selected), [6,7,8]);
    for (const idx of [6,7,8]) {
      const orb = orbAt(b, idx);
      assert.equal(orb, nodes[idx]); assert.equal(style(orb.querySelector('.orb-fog')).opacity, '0.26');
      assert.equal(style(orb.querySelector('.orb-fog-wisp')).animationPlayState, 'running');
      assert.equal(style(orb).outline, '2px solid #ffebaa'); // jsdom keeps the outline shorthand
    }
    assert.equal(style(orbAt(b, 9).querySelector('.orb-material')).opacity, '0');
    r.tryExtendChain(6); // actual backtracking, not merely clearing CSS in the test
    assert.deepEqual(Array.from(r.state.selected), [6]);
    for (const idx of [7,8]) {
      assert.equal(orbAt(b, idx), nodes[idx]);
      assert.equal(style(nodes[idx]).backgroundColor, 'rgba(0, 0, 0, 0)');
      assert.equal(style(nodes[idx].querySelector('.orb-fog')).opacity, '0');
      assert.equal(style(nodes[idx].querySelector('.orb-fog-wisp')).animationPlayState, 'paused');
    }
    assert.equal(JSON.stringify(r.state.board), board); assert.equal(JSON.stringify(r.state.rngSeeds), rng);
    assert.equal(JSON.stringify(r.state.equipment), equipment); assert.equal(r.state.turn, 0); assert.equal(r.state.chainCount, 0);
    assert.equal(doc.querySelectorAll('.orb-burst,[data-motion]').length, 0); assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

for (const region of ['fire', 'air', 'earth', 'water']) test(`magitech monster readability: ${region} ordinary skin is shared; special/boss portraits show stable assigned elements through preview and Continue`, async () => {
  let b = await orbFixture({ region });
  const names = { fire: 'fire_spark', air: 'air_spirit', earth: 'earth_golem', water: 'water_elemental' };
  try {
    let r = b.raid, doc = b.dom.window.document;
    showOrbFixture(b, idx => {
      const type = idx < 4 ? 0 : idx === 4 ? 1 : idx - 3;
      return { type: 'skull', skull: Object.assign(r.makeSkull(type === 1, type > 1, type), { atk: 0, hp: 50, maxHp: 50 }) };
    });
    const before = JSON.stringify(r.state), beforeRng = JSON.stringify(r.state.rngSeeds);
    const images = [...doc.querySelectorAll('.skull-art')], portraits = images.map(n => n.dataset.portrait), sources = images.map(n => n.src);
    assert.equal(images.length, 36);
    assert.equal(new Set(r.state.board.slice(0, 4).map(c => (c.skull.uid - 1) % 4)).size, 4, 'exercise all old UID-based elemental families');
    assert.deepEqual(portraits.slice(0, 4), Array(4).fill(names[region]));
    assert.equal(new Set(sources.slice(0, 4)).size, 1, 'ordinary means ONE identical skin, not four related ones');
    for (const [idx, orb] of [...doc.querySelectorAll('.cell > .raid-orb')].entries()) {
      assert.equal(orb.dataset.element, region);
      assert.ok(portraits[idx].startsWith(region + '_'));
    }
    for (const idx of Array.from({ length: 32 }, (_, i) => i + 4)) assert.notEqual(sources[idx], sources[0], 'boss/special is visibly different from ordinary');
    const catalog = b.dom.window.RAID_MONSTER_CATALOG;
    const readyPortraits = [];
    for (const type of catalog.ready_types) {
      const idx = type + 3, expected = `${region}_special_${String(type).padStart(2, '0')}`;
      assert.equal(portraits[idx], expected); readyPortraits.push(sources[idx]);
      assert.notEqual(sources[idx], sources[4], 'boss is not reused as a ready special skin');
    }
    assert.equal(new Set(readyPortraits).size, catalog.ready_types.length);
    assert.equal(catalog.complete, catalog.expected_types.every(type => catalog.ready_types.includes(type)));
    assert.equal(JSON.stringify(r.state), before); assert.equal(JSON.stringify(r.state.rngSeeds), beforeRng);
    // All 31 inherited special types, including the newly completed Lich, are
    // on this board; every one must have its own assigned-element portrait.
    doc.querySelector('#menu-btn').click(); doc.querySelector('#menu-classes').click();
    const other = region === 'water' ? 'fire' : 'water';
    doc.querySelector(`button[data-raid-region="${other}"]`).click();
    assert.equal(doc.documentElement.dataset.raidRegion, region);
    assert.deepEqual([...doc.querySelectorAll('.skull-art')], images);
    assert.deepEqual(images.map(n => n.dataset.portrait), portraits);
    assert.equal(JSON.stringify(r.state), before);
    doc.querySelector('#picker-resume').click();
    const key = magitechKey('raid:activeRun'), saved = JSON.parse(b.dom.window.localStorage.getItem(key));
    saved.orbElements = Array.from({ length: 36 }, (_, idx) => (idx + 2) % 4); // NOT combat state.
    b.dom.window.localStorage.setItem(key, JSON.stringify(saved));
    const storage = raidStorage(b.dom.window); b.dom.window.close(); // No pagehide rewrite of the deliberate mismatch.
    b = await openMagitech({ saved: storage, start: false, setup: orbAnimationHarness }); r = b.raid; doc = b.dom.window.document;
    doc.querySelector('#picker-resume').click();
    assert.equal(doc.documentElement.dataset.raidRegion, region);
    assert.deepEqual([...doc.querySelectorAll('.skull-art')].map(n => n.dataset.portrait), portraits);
    assert.deepEqual([...doc.querySelectorAll('.skull-art')].map(n => n.src), sources);
    for (const orb of [...doc.querySelectorAll('.cell > .raid-orb')]) assert.equal(orb.dataset.element, region);
    assert.equal(JSON.stringify(r.state.rngSeeds), beforeRng);
    assert.deepEqual(JSON.parse(b.dom.window.localStorage.getItem(key)).combat, saved.combat);
    for (const c of r.state.board) assert.equal(c.skull.hp, 50);
    assert.equal(r.baseDamage(), 3); assert.equal(r.swordDamage(3), 9);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech monster readability: falling survivors retain the same UID orb/image and region skin, without animation rewards or a cosmetic RNG draw', async () => {
  const b = await orbFixture({ region: 'water' });
  try {
    const r = b.raid;
    const skull = Object.assign(r.makeSkull(false, false, 0), { atk: 0, def: 99, hp: 50, maxHp: 50, enteredTurn: -1 });
    showOrbFixture(b, idx => idx === 0 ? { type: 'skull', skull } : { type: [24, 30, 31].includes(idx) ? 'coin' : 'sword' });
    const survivor = orbAt(b, 0), image = survivor.querySelector('img'), portrait = image.dataset.portrait, source = image.src;
    assert.equal(portrait, 'water_elemental');
    [24,30,31].forEach(idx => r.tryExtendChain(idx)); r.resolveChain();
    await until(() => r.state.hero.gold === 6);
    const idx = r.state.board.findIndex(c => c.type === 'skull' && c.skull.uid === skull.uid);
    assert.equal(orbAt(b, idx), survivor); assert.equal(survivor.querySelector('img'), image);
    assert.equal(survivor.dataset.element, 'water'); assert.equal(image.dataset.portrait, portrait); assert.equal(image.src, source);
    const before = orbGameplay(b); b.dom.window.__orbTest.finish(); assert.equal(orbGameplay(b), before);
    await until(() => r.state.turn === 1 && !r.state.resolving);
    assert.equal(survivor.querySelector('img'), image); assert.equal(image.src, source);
    assert.equal(r.state.hero.gold, 6); assert.equal(r.state.chainCount, 1);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

// New combat is exercised on the GENERATED page, with explicit assigned
// elements. Legacy tests below use a complete v1 shape, never a partial downgrade.
// First-entry release notes are UI metadata, never a run/save migration.
const updatesKey = magitechKey('raid:updatesSeenBuild');
const updatesReleaseKey = magitechKey('raid:updatesSeenRelease');
const updateBuild = b => b.dom.window.document.querySelector('meta[name="raid-build"]').content;
const latestUpdateRelease = b => String(Math.max(...[...b.dom.window.document.querySelectorAll('#updates-modal li[data-release]')].map(n => Number(n.dataset.release))));
const updateLayer = b => b.dom.window.document.querySelector('#updates-modal');
const acknowledgeUpdate = b => b.dom.window.document.querySelector('#updates-close').click();

test('magitech update notice: first entry explains this release/history, never starts a run, and acknowledgement suppresses only this build', async () => {
  let b = await openMagitech({ start: false, dismissUpdates: false });
  try {
    const doc = b.dom.window.document, build = updateBuild(b), latest = latestUpdateRelease(b);
    assert.ok(updateLayer(b)?.classList.contains('show'));
    assert.equal(updateLayer(b).hidden, false); assert.equal(updateLayer(b).getAttribute('aria-modal'), 'true');
    assert.equal(b.raid.state, null); assert.equal(b.dom.window.localStorage.getItem(updatesKey), null);
    assert.equal(b.dom.window.localStorage.getItem(magitechKey('raid:activeRun')), null);
    assert.match(doc.querySelector('#updates-build').textContent, new RegExp(build));
    assert.equal(doc.querySelectorAll('#updates-current li').length, 1, 'shows only the latest unread release above the fold');
    const currentReleaseItem = doc.querySelector('#updates-current li[data-release]');
    assert.ok(currentReleaseItem && currentReleaseItem.textContent.trim().length > 20, 'current release item has non-empty release notes');
    assert.match(doc.querySelector('#updates-history').textContent, /RAID выучил английский/);
    assert.match(doc.querySelector('#updates-history').textContent, /Плашка расчёта цепочки переехала наверх/);
    assert.match(doc.querySelector('#updates-history').textContent, /Большая сушка графики: ещё не легендарный DOOM/);
    assert.match(doc.querySelector('#updates-history').textContent, /77-е достижение «Я всё вижу», лимиты снаряжения в «Свойствах» и «Апгрейде»/);
    assert.match(doc.querySelector('#updates-history').textContent, /Дорогие плитки и глянцевые значки пассивов\/изъянов/);
    assert.match(doc.querySelector('#updates-history').textContent, /Новое окно «Рекорды и статистика» с иконками и без скролла всего окна/);
    assert.match(doc.querySelector('#updates-history').textContent, /Большая переработка названий и описаний монстров, умений и улучшений/);
    assert.match(doc.querySelector('#updates-history').textContent, /Подсказка Желе-Щита, новое взрывное зелье-бомба/);
    assert.match(doc.querySelector('#updates-history').textContent, /Чистый экран Гаража и обновлённые карточки «Продолжить»/);
    assert.match(doc.querySelector('#updates-history').textContent, /Вертикальные карточки «Продолжить» с портретом меха/);
    assert.match(doc.querySelector('#updates-history').textContent, /Отдельные сохранения для каждого режима/);
    assert.match(doc.querySelector('#updates-history').textContent, /Понятное открытие закрытых мехов/);
    assert.match(doc.querySelector('#updates-history').textContent, /Стабильные 60 FPS в долгих забегах/);
    assert.match(doc.querySelector('#updates-history').textContent, /Объёмное 3D-покачивание монет/);
    assert.match(doc.querySelector('#updates-history').textContent, /Ускорение загрузки и плавность на телефонах/);
    assert.match(doc.querySelector('#updates-history').textContent, /Чистый классический бой без стихий/);
    assert.match(doc.querySelector('#updates-history').textContent, /Гладкие удары мечами без микрорывков/);
    assert.match(doc.querySelector('#updates-history').textContent, /Чёткий неспешный взрыв, плавные удары мечами и отложенные окна/);
    assert.match(doc.querySelector('#updates-history').textContent, /Последовательный взрыв и свободное падение каждого шарика/);
    assert.match(doc.querySelector('#updates-history').textContent, /Шёлковое 60-fps падение плиток без стоп-кадров/);
    assert.match(doc.querySelector('#updates-history').textContent, /Звуки умений сбора ресурсов/);
    assert.match(doc.querySelector('#updates-history').textContent, /Два звука брони/);
    assert.match(doc.querySelector('#updates-history').textContent, /Подсказка перехода Лича в филактерий/);
    assert.match(doc.querySelector('#updates-history').textContent, /Компактная боевая шапка/);
    assert.match(doc.querySelector('#updates-history').textContent, /Два звука зелий/);
    assert.match(doc.querySelector('#updates-history').textContent, /Новые иконки умений/);
    assert.match(doc.querySelector('#updates-history').textContent, /Склонность пилота.*перед каждым рейдом/s);
    assert.match(doc.querySelector('#updates-history').textContent, /30%.*20%.*25%/s);
    assert.match(doc.querySelector('#updates-history').textContent, /уровня 3.*5%/s);
    assert.match(doc.querySelector('#updates-history').textContent, /не постоянная/);
    assert.match(doc.querySelector('#updates-history').textContent, /Выход после поражения.*К выбору меха.*Закрыть Mini App/s);
    assert.match(doc.querySelector('#updates-history').textContent, /Настройки прямо на игровом экране/);
    assert.match(doc.querySelector('#updates-history').textContent, /шестерёнк/);
    assert.match(doc.querySelector('#updates-history').textContent, /полупрозрачн/);
    assert.match(doc.querySelector('#updates-history').textContent, /Кружки.*анимации и звук/);
    assert.match(doc.querySelector('#updates-history').textContent, /Цели «Перенастройки» сохраняются/);
    assert.match(doc.querySelector('#updates-history').textContent, /мех и пилот/);
    assert.match(doc.querySelector('#updates-history').textContent, /смертным врагом/);
    assert.match(doc.querySelector('#updates-history').textContent, /Новых бонусов.*нет/);
    assert.doesNotMatch(doc.querySelector('#updates-current').textContent, /Новый модуль|Новых? портрет/);
    assert.match(doc.querySelector('#updates-history').textContent, /по порядку выбора/);
    assert.match(doc.querySelector('#updates-history').textContent, /от первой выбранной к последней/);
    assert.match(doc.querySelector('#updates-history').textContent, /Перенастройка/);
    assert.match(doc.querySelector('#updates-history').textContent, /12 ходов/);
    assert.match(doc.querySelector('#updates-history').textContent, /1–3/);
    assert.match(doc.querySelector('#updates-history').textContent, /короче/);
    assert.match(doc.querySelector('#updates-history').textContent, /31.*4/);
    assert.match(doc.querySelector('#updates-history').textContent, /четыр[её]х.*стихи/);
    assert.match(doc.querySelector('#updates-history').textContent, /без общей временной замены/);
    assert.match(doc.querySelector('#updates-history').textContent, /10.*образ/);
    assert.match(doc.querySelector('#updates-history').textContent, /Лич/);
    assert.ok(doc.querySelectorAll('#updates-history li').length >= 3);
    assert.match(doc.querySelector('#updates-history').textContent, /Стихи|стихи/);
    assert.match(doc.querySelector('#updates-boundary').textContent, /Открытая бета.*облаке/i);
    doc.querySelector('.picker-card-btn:not(.locked)').click();
    assert.equal(b.raid.state, null, 'a synthetic background click cannot start a hidden run');
    assert.equal(b.raid.newGame(10), false); assert.equal(b.raid.resumeSavedRun(), false);
    acknowledgeUpdate(b);
    assert.equal(updateLayer(b).hidden, true); assert.equal(b.raid.state, null);
    assert.equal(b.dom.window.localStorage.getItem(updatesKey), build);
    assert.equal(b.dom.window.localStorage.getItem(updatesReleaseKey), latest);
    const saved = raidStorage(b.dom.window); b.dom.window.close();
    b = await openMagitech({ saved, start: false, dismissUpdates: false });
    assert.equal(updateLayer(b).hidden, true); assert.equal(b.raid.state, null);
    b.dom.window.document.querySelector('#picker-updates').click();
    assert.equal(updateLayer(b).hidden, false, 'the history remains available after acknowledgement');
    assert.equal(b.dom.window.document.querySelector('#updates-current').hidden, true, 'already-read updates do not repeat above the fold');
    assert.equal(b.dom.window.document.querySelectorAll('#updates-current li').length, 0);
    assert.equal(b.dom.window.document.querySelector('#updates-history').open, true);
    acknowledgeUpdate(b);
    assert.equal(b.dom.window.localStorage.getItem(updatesKey), build);
    assert.equal(b.dom.window.localStorage.getItem(updatesReleaseKey), latest);
    assert.equal(b.raid.state, null); assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech update notice: shows only unread releases since last seen release and suppresses already-read builds', async () => {
  let b = await openMagitech({ start: false, dismissUpdates: false });
  const releases = [...new Set([...b.dom.window.document.querySelectorAll('#updates-modal li[data-release]')]
    .map(n => Number(n.dataset.release)))].sort((a, z) => z - a);
  const latest = releases[0], previouslySeen = releases[2];
  b.dom.window.close();
  // Returning player who missed 2 releases sees exactly those 2 unread entries,
  // even if a withdrawn release number leaves a gap in the sequence.
  b = await openMagitech({
    saved: { [updatesKey]: '000000000000', [updatesReleaseKey]: String(previouslySeen) },
    start: false,
    dismissUpdates: false,
  });
  try {
    const doc = b.dom.window.document;
    assert.equal(updateLayer(b).hidden, false);
    const unread = [...doc.querySelectorAll('#updates-current li[data-release]')].map(n => Number(n.dataset.release));
    assert.deepEqual(unread, releases.slice(0, 2));
    assert.equal(doc.querySelector('#updates-history').open, false);
    assert.ok([...doc.querySelectorAll('#updates-history li[data-release]')].every(n => Number(n.dataset.release) <= previouslySeen));
    acknowledgeUpdate(b);
    assert.equal(b.dom.window.localStorage.getItem(updatesReleaseKey), String(latest));
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
  // Player who already read the latest release does not get nagged even if the build hash changed.
  b = await openMagitech({
    saved: { [updatesKey]: '000000000000', [updatesReleaseKey]: String(latest) },
    start: false,
    dismissUpdates: false,
  });
  try {
    assert.equal(updateLayer(b).hidden, true);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech rollback #130: players who saw #128 or #129 get an accurate notice without altering their saved run', async () => {
  const seed = await openMagitech();
  assert.equal(seed.raid.saveRun(), true);
  const initialStorage = raidStorage(seed.dom.window), runKey = magitechKey('raid:activeRun');
  const savedRun = initialStorage[runKey];
  assert.ok(savedRun);
  seed.dom.window.close();

  // A release whose fix lives in the APK must say so: a player on an older
  // version gets the web build and wonders why nothing changed. The number here
  // is the build that first carried the frame-rate request.
  {
    const apkBound = require('node:fs').readFileSync(require('node:path').join(__dirname, 'raid_magitech.html'), 'utf8');
    assert.match(apkBound, /data-release="147"[^]*?1\.2\.4/, 'the display-rate note names the app version that carries it');
    const gradle = require('node:fs').readFileSync(require('node:path').join(root, 'android', 'app', 'build.gradle.kts'), 'utf8');
    assert.match(gradle, /\?: 125/, 'the APK version matches the current build');
    assert.match(gradle, /\?: "1\.2\.5"/);
  }

  const newestReleases = Array.from({ length: 23 }, (_, i) => String(151 - i));
  for (const seen of ['128', '129', '130', '132', '133', '134', '135']) {
    const expected = newestReleases.filter(release => Number(release) > Number(seen));
    const b = await openMagitech({
      saved: { ...initialStorage, [updatesKey]: '58a7284cd014', [updatesReleaseKey]: seen },
      start: false, dismissUpdates: false,
    });
    try {
      const doc = b.dom.window.document;
      assert.equal(updateLayer(b).hidden, false);
      assert.equal(b.raid.state, null, 'the notice does not start or resume a run');
      assert.deepEqual([...doc.querySelectorAll('#updates-current li[data-release]')].map(n => n.dataset.release), expected);
      const notice = doc.querySelector('li[data-release="130"]');
      const previous = doc.querySelector('li[data-release="129"]');
      assert.match(notice.textContent, /Отменили последнее изменение/);
      assert.match(previous.textContent, /Эти изменения отменены в выпуске #130/);
      b.raid.setLanguage('en');
      assert.match(notice.textContent, /rolled back the last change/i);
      assert.match(previous.textContent, /these changes were rolled back in release #130/i);
      assert.equal(b.dom.window.localStorage.getItem(runKey), savedRun);
      acknowledgeUpdate(b);
      assert.equal(b.dom.window.localStorage.getItem(updatesReleaseKey), '151');
      assert.equal(b.dom.window.localStorage.getItem(runKey), savedRun, 'reading the rollback notice never rewrites the checkpoint');
      const saved = raidStorage(b.dom.window);
      const reopened = await openMagitech({ saved, start: false, dismissUpdates: false });
      try {
        assert.equal(updateLayer(reopened).hidden, true, 'acknowledged notice is not repeated');
        assert.equal(reopened.dom.window.localStorage.getItem(runKey), savedRun);
        assert.deepEqual(reopened.errors, []);
      } finally { reopened.dom.window.close(); }
      assert.deepEqual(b.errors, []);
    } finally { b.dom.window.close(); }
  }
});

test('magitech update notice: minor releases group without crossing read markers and keep localized details', async () => {
  const template = require('node:fs').readFileSync(require('node:path').join(__dirname, 'raid_magitech.html'), 'utf8');
  const expected = [...template.matchAll(/<li data-release="(\d+)">/g)].map(match => Number(match[1])).sort((a, b) => b - a);
  const [latest, previous] = expected;
  assert.equal(new Set(expected).size, expected.length, 'the source contains no duplicate release IDs');
  const b = await openMagitech({
    saved: { [updatesKey]: '000000000000', [updatesReleaseKey]: String(latest) },
    start: false, dismissUpdates: false,
  });
  try {
    const doc = b.dom.window.document, storage = b.dom.window.localStorage;
    assert.equal(updateLayer(b).hidden, true, 'a read release does not reopen merely because the build changed');
    doc.querySelector('#picker-updates').click();
    const ids = selector => [...doc.querySelectorAll(`${selector} li[data-release]`)].map(node => Number(node.dataset.release)).sort((a, b) => b - a);
    const verifyPartition = seen => {
      assert.deepEqual(ids('#updates-current'), expected.filter(id => id > seen), 'every unread release is present exactly once');
      assert.deepEqual(ids('#updates-history'), expected.filter(id => id <= seen), 'every read release remains in the history');
      for (const list of doc.querySelectorAll('#updates-current, #updates-history .updates-archive-previous, #updates-history > ol')) {
        const positions = [...list.children].map(node => Number(node.dataset.release) || Math.max(...[...node.querySelectorAll('li[data-release]')].map(child => Number(child.dataset.release))));
        assert.deepEqual(positions, [...positions].sort((a, z) => z - a), 'each group occupies its newest release position');
      }
      for (const id of [23, 33, 47, 54, 84, 89, 91, 96, 99, 100, 101, 108, 115, 120, 123, 124, 125, 126, 127, 128]) {
        const note = doc.querySelector(`#updates-modal li[data-release="${id}"]`);
        assert.ok(note && !note.closest('.updates-group'), `important release ${id} stays separate`);
      }
    };
    verifyPartition(latest);
    const history = doc.querySelector('#updates-history');
    assert.equal(history.open, true);
    const groups = [...history.querySelectorAll('.updates-group-details')];
    assert.equal(groups.length, 9);
    assert.ok(groups.every(group => !group.open), 'details start collapsed');
    assert.equal(groups.reduce((total, group) => total + group.querySelectorAll('li[data-release]').length, 0), 41);
    const memberships = new Map(groups.map(group => [group.dataset.updateGroup,
      [...group.querySelectorAll('li[data-release]')].map(node => Number(node.dataset.release))]));
    let sound = history.querySelector('[data-update-group="sound"]');
    assert.deepEqual([...sound.querySelectorAll('li[data-release]')].map(node => Number(node.dataset.release)), [35, 34, 31, 25, 24, 22]);
    assert.match(sound.previousElementSibling.textContent, /Оркестр плиток сыгрался/);
    const originalSound = sound, soundSummary = sound.querySelector('summary'), body = doc.querySelector('#updates-body');
    soundSummary.click(); soundSummary.focus(); body.scrollTop = 3250;
    // JSDOM has no layout: model a translated history that becomes 250px shorter
    // above the focused summary, so a pixel-only restore would lose its place.
    body.getBoundingClientRect = () => ({ top: 100, bottom: 600, width: 300, height: 500 });
    soundSummary.getBoundingClientRect = () => {
      const contentOffset = doc.documentElement.lang === 'en' ? 3300 : 3550;
      const top = 100 + contentOffset - body.scrollTop;
      return { top, bottom: top + 44, width: 200, height: 44 };
    };
    assert.equal(soundSummary.getBoundingClientRect().top, 400);
    assert.equal(sound.open, true, 'the original release details can be opened');
    assert.equal(doc.activeElement, soundSummary);
    b.raid.setLanguage('en');
    sound = doc.querySelector('#updates-history [data-update-group="sound"]');
    assert.equal(sound, originalSound, 'language changes translate in place');
    assert.equal(doc.activeElement, soundSummary, 'keyboard focus stays on the chosen details');
    assert.equal(body.scrollTop, 3000, 'scroll adjusts to the translated content height');
    assert.equal(soundSummary.getBoundingClientRect().top, 400, 'the focused entry stays in place');
    assert.equal(doc.querySelector('#updates-history').open, true, 'language changes keep the history open');
    assert.equal(sound.open, true, 'language changes keep the chosen details open');
    assert.match(sound.previousElementSibling.textContent, /tile orchestra found its rhythm/i);
    assert.match(sound.querySelector('summary').textContent, /Release details \(6\)/);
    assert.match(sound.querySelector('li[data-release="22"]').textContent, /Separate music switches and sword sounds/i);
    assert.ok(groups.every(group => !/[А-Яа-яЁё]/.test(group.previousElementSibling.textContent + group.querySelector('summary').textContent)), 'all summaries switch to English');
    assert.match(doc.querySelector('#updates-history-note').textContent, /chronicle/i);
    b.raid.setLanguage('ru');
    sound = doc.querySelector('#updates-history [data-update-group="sound"]');
    assert.equal(sound, originalSound);
    assert.equal(doc.activeElement, soundSummary);
    assert.equal(body.scrollTop, 3250);
    assert.equal(soundSummary.getBoundingClientRect().top, 400);
    assert.equal(sound.open, true);
    assert.match(sound.querySelector('li[data-release="22"]').textContent, /Независимые настройки музыки и звуки мечей/);
    body.focus();
    b.raid.setLanguage('en');
    assert.equal(doc.activeElement, body);
    assert.equal(soundSummary.getBoundingClientRect().top, 400, 'the first visible entry anchors reading even without focus on a group');
    b.raid.setLanguage('ru');
    assert.equal(soundSummary.getBoundingClientRect().top, 400);
    verifyPartition(latest);

    const reopenAt = seen => {
      acknowledgeUpdate(b);
      storage.setItem(updatesReleaseKey, String(seen));
      doc.querySelector('#picker-updates').click();
      verifyPartition(seen);
    };
    reopenAt(1);
    for (const [id, members] of memberships) {
      const group = doc.querySelector(`#updates-current [data-update-group="${id}"]`);
      assert.ok(group, `${id} groups fully unread releases`);
      assert.deepEqual([...group.querySelectorAll('li[data-release]')].map(node => Number(node.dataset.release)), members);
      assert.equal(doc.querySelector(`#updates-history [data-update-group="${id}"]`), null);
    }
    for (const [id, members] of memberships) {
      const split = Math.floor((members[0] + members.at(-1)) / 2);
      reopenAt(split);
      assert.equal(doc.querySelector(`[data-update-group="${id}"]`), null, `${id} is not grouped across the read marker`);
      for (const release of members) {
        const list = release > split ? '#updates-current' : '#updates-history';
        assert.equal(doc.querySelector(`${list} li[data-release="${release}"]`).closest('.updates-group'), null);
      }
    }
    reopenAt(21);
    const unreadSound = doc.querySelector('#updates-current [data-update-group="sound"]');
    assert.ok(unreadSound, 'a fully unread group stays unread');
    assert.equal(doc.querySelector('#updates-history [data-update-group="sound"]'), null);
    assert.equal(doc.querySelector('#updates-history').open, false);
    const unreadCount = expected.filter(id => id > 21).length;
    assert.ok(doc.querySelector('#updates-description').textContent.includes(`(${unreadCount})`), 'the count is releases, not visible groups');
    unreadSound.querySelector('summary').click(); unreadSound.querySelector('summary').focus();
    b.raid.setLanguage('en');
    assert.equal(doc.querySelector('#updates-history').open, false);
    assert.equal(unreadSound.open, true);
    assert.equal(doc.activeElement, unreadSound.querySelector('summary'));
    assert.ok(doc.querySelector('#updates-description').textContent.includes(`Unread updates (${unreadCount})`));
    assert.match(unreadSound.querySelector('li[data-release="22"]').textContent, /Separate music switches/i);
    b.raid.setLanguage('ru');
    assert.equal(unreadSound.open, true);
    assert.ok(doc.querySelector('#updates-description').textContent.includes(`Непрочитанные обновления (${unreadCount})`));
    reopenAt(25);
    assert.equal(doc.querySelector('[data-update-group="sound"]'), null, 'a split group remains individual on both sides');
    for (const id of [35, 34, 31, 25, 24, 22]) {
      assert.equal(doc.querySelector(`li[data-release="${id}"]`).closest('.updates-group'), null);
    }
    reopenAt(35);
    assert.ok(doc.querySelector('#updates-history [data-update-group="sound"]'), 'a fully read group moves to history');
    assert.equal(doc.querySelector('#updates-current [data-update-group="sound"]'), null);
    reopenAt(119);
    assert.ok(doc.querySelector('#updates-current [data-update-group="labels"]'));
    assert.equal(doc.querySelector('li[data-release="119"]'), null, 'the withdrawn ID stays retired');
    reopenAt(121);
    assert.equal(doc.querySelector('[data-update-group="labels"]'), null);
    assert.ok(doc.querySelector('#updates-current li[data-release="122"]'));
    assert.ok(doc.querySelector('#updates-history li[data-release="121"]'));
    reopenAt(previous);
    assert.deepEqual(ids('#updates-current'), [latest], 'only the latest release is unread');
    acknowledgeUpdate(b);
    assert.equal(storage.getItem(updatesReleaseKey), String(latest));
    assert.equal(b.raid.state, null);
    assert.equal(storage.getItem(magitechKey('raid:activeRun')), null);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech update notice: a withdrawn release stays absent and the next release is still shown', async () => {
  let b = await openMagitech({
    saved: { [updatesKey]: '000000000000', [updatesReleaseKey]: '119' },
    start: false, dismissUpdates: false,
  });
  try {
    const doc = b.dom.window.document, latest = latestUpdateRelease(b);
    assert.ok(Number(latest) > 119);
    assert.equal(updateLayer(b).hidden, false, 'new releases are shown even if 119 was already seen');
    const newerReleases = [...doc.querySelectorAll('#updates-modal li[data-release]')]
      .map(n => Number(n.dataset.release)).filter(n => n > 119).sort((a, z) => z - a).map(String);
    assert.deepEqual([...doc.querySelectorAll('#updates-current li[data-release]')].map(n => Number(n.dataset.release)).sort((a, z) => z - a).map(String), newerReleases);
    assert.ok(newerReleases.includes('120'), 'a later release remains unread after the withdrawn one');
    assert.equal(doc.querySelector('#updates-modal li[data-release="119"]'), null);
    acknowledgeUpdate(b);
    assert.equal(b.dom.window.localStorage.getItem(updatesReleaseKey), latest);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }

  b = await openMagitech({
    saved: { [updatesKey]: '000000000000', [updatesReleaseKey]: '999999' },
    start: false, dismissUpdates: false,
  });
  try {
    const doc = b.dom.window.document;
    assert.equal(updateLayer(b).hidden, true);
    doc.querySelector('#picker-updates').click();
    assert.equal(doc.querySelector('#updates-current').hidden, true);
    assert.equal(doc.querySelector('#updates-modal li[data-release="119"]'), null);
    acknowledgeUpdate(b);
    assert.equal(b.dom.window.localStorage.getItem(updatesReleaseKey), '999999', 'manual history never rolls a newer marker back');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

for (const value of ['000000000000', '{not a json save', '<img src=x onerror=window.BAD_UPDATE=1>']) test(`magitech update notice: obsolete/malformed marker ${value.slice(0, 12)} is not a game save or executable HTML`, async () => {
  const saved = { [updatesKey]: value, 'raid:activeRun': 'classic sentinel', 'raid:tg:701:history': 'classic account' };
  const b = await openMagitech({ saved, start: false, dismissUpdates: false, url: 'https://raid.test/?build=000000000000' });
  try {
    assert.equal(updateLayer(b).hidden, false); assert.equal(b.raid.state, null);
    assert.equal(b.dom.window.BAD_UPDATE, undefined);
    assert.notEqual(updateBuild(b), '000000000000', 'query hints cannot select the content build');
    acknowledgeUpdate(b);
    assert.equal(b.dom.window.localStorage.getItem(updatesKey), updateBuild(b));
    for (const [key, raw] of Object.entries(saved)) if (key !== updatesKey) assert.equal(b.dom.window.localStorage.getItem(key), raw);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech update notice: keyboard focus stays inside, Escape acknowledges, and prior inert/ARIA attributes are restored', async () => {
  const b = await openMagitech({ start: false, dismissUpdates: false, setup(w) {
    w.document.addEventListener('DOMContentLoaded', () => { w.document.querySelector('#help-modal').setAttribute('inert', ''); });
  } });
  try {
    const doc = b.dom.window.document, title = doc.querySelector('#updates-title');
    const body = doc.querySelector('#updates-body'), close = doc.querySelector('#updates-close');
    assert.equal(doc.activeElement, title);
    assert.equal(doc.querySelector('#class-picker').getAttribute('aria-hidden'), 'true');
    assert.equal(doc.querySelector('#class-picker').hasAttribute('inert'), true);
    title.dispatchEvent(new b.dom.window.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
    assert.equal(doc.activeElement, close);
    close.dispatchEvent(new b.dom.window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    assert.equal(doc.activeElement, body);
    body.dispatchEvent(new b.dom.window.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
    assert.equal(doc.activeElement, close);
    close.dispatchEvent(new b.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    assert.equal(updateLayer(b).hidden, true);
    assert.equal(doc.querySelector('#class-picker').hasAttribute('inert'), false);
    assert.equal(doc.querySelector('#class-picker').getAttribute('aria-hidden'), null);
    assert.equal(doc.querySelector('#raid-effects').getAttribute('aria-hidden'), 'true');
    assert.equal(doc.querySelector('#help-modal').hasAttribute('inert'), true);
    assert.equal(doc.activeElement, doc.querySelector('#picker-updates'));
    assert.equal(b.raid.state, null); assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

for (const operation of ['getItem', 'setItem']) test(`magitech update notice: denied ${operation} is visible and non-blocking, does not touch progress or pretend persistence`, async () => {
  const b = await openMagitech({ start: false, dismissUpdates: false, setup(w) {
    const original = w.Storage.prototype[operation];
    w.Storage.prototype[operation] = function(key, ...args) {
      if (key === updatesKey) throw new Error('test blocked release marker');
      return original.call(this, key, ...args);
    };
    if (operation === 'getItem') {
      const write = w.Storage.prototype.setItem;
      w.Storage.prototype.setItem = function(key, ...args) {
        if (key === updatesKey) throw new Error('test fully blocked release marker');
        return write.call(this, key, ...args);
      };
    }
  } });
  try {
    assert.equal(updateLayer(b).hidden, false); assert.equal(b.raid.state, null);
    if (operation === 'getItem') assert.equal(b.dom.window.document.querySelector('#updates-storage-note').hidden, false);
    acknowledgeUpdate(b);
    assert.equal(updateLayer(b).hidden, true);
    const note = b.dom.window.document.querySelector('#picker-updates-status');
    assert.equal(note.hidden, false); assert.match(note.textContent, /не удалось|не сохран/i);
    assert.equal(b.dom.window.localStorage.length, 0);
    launchMagitechMech(b.dom.window.document);
    assert.ok(b.raid.state, 'the informational popup cannot lock gameplay on quota failure');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech update notice: classic, magitech browser and each Telegram profile have independent build acknowledgements', async () => {
  let b = await openMagitech({ start: false, dismissUpdates: false });
  try {
    const build = updateBuild(b); b.dom.window.close();
    const sentinel = { [updatesKey]: build, 'raid:updatesSeenBuild': 'classic', 'raid:tg:701:updatesSeenBuild': 'classic account' };
    b = await openMagitech({ saved: sentinel, start: false, dismissUpdates: false, url: testerRaidUrl, setup(w) { w.Telegram = { WebApp: localAccountSDK(701) }; } });
    assert.equal(updateLayer(b).hidden, false, 'browser acknowledgement is not a Telegram acknowledgement');
    acknowledgeUpdate(b);
    const first = raidStorage(b.dom.window);
    assert.equal(first[magitechAccountKey(701, 'raid:updatesSeenBuild')], build);
    for (const [key, value] of Object.entries(sentinel)) assert.equal(first[key], value);
    b.dom.window.close();
    b = await openMagitech({ saved: first, start: false, dismissUpdates: false, url: testerRaidUrl, setup(w) { w.Telegram = { WebApp: localAccountSDK(702) }; } });
    assert.equal(updateLayer(b).hidden, false); acknowledgeUpdate(b);
    const both = raidStorage(b.dom.window);
    for (const [key, value] of Object.entries(first)) assert.equal(both[key], value);
    assert.equal(both[magitechAccountKey(702, 'raid:updatesSeenBuild')], build);
    b.dom.window.close();
    b = await openMagitech({ saved: both, start: false, dismissUpdates: false, url: testerRaidUrl, setup(w) { w.Telegram = { WebApp: localAccountSDK(701) }; } });
    assert.equal(updateLayer(b).hidden, true); assert.equal(b.raid.state, null);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech update notice: late Telegram SDK defers the automatic popup until its own ID is available, never uses the browser marker', async () => {
  const b = await openMagitech({ start: false, dismissUpdates: false, url: testerRaidUrl });
  try {
    const doc = b.dom.window.document;
    assert.equal(updateLayer(b).hidden, true);
    assert.deepEqual(raidStorage(b.dom.window), {});
    b.dom.window.Telegram = { WebApp: localAccountSDK(703) };
    doc.querySelector('script[src="https://telegram.org/js/telegram-web-app.js"]').onload();
    assert.equal(updateLayer(b).hidden, false); assert.equal(b.raid.state, null);
    acknowledgeUpdate(b);
    assert.deepEqual(raidStorage(b.dom.window), {
      [magitechAccountKey(703, 'raid:updatesSeenBuild')]: updateBuild(b),
      [magitechAccountKey(703, 'raid:updatesSeenRelease')]: latestUpdateRelease(b),
    });
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech update notice: changing account while open cannot acknowledge either account or write a shared marker', async () => {
  const sdk = localAccountSDK(704);
  const b = await openMagitech({ start: false, dismissUpdates: false, url: testerRaidUrl, setup(w) { w.Telegram = { WebApp: sdk }; } });
  try {
    assert.equal(updateLayer(b).hidden, false);
    sdk.initDataUnsafe.user.id = 705;
    acknowledgeUpdate(b);
    assert.equal(updateLayer(b).hidden, true); assert.deepEqual(raidStorage(b.dom.window), {});
    assert.match(b.dom.window.document.querySelector('#picker-profile-status').textContent, /смен|заново/);
    assert.equal(b.dom.window.document.querySelector('#picker-updates-status').hidden, false);
    assert.equal(b.raid.state, null); assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech update notice: manual history preserves live board/image identity, worn gear, all RNG and raw checkpoints', async () => {
  const b = await openMagitech();
  try {
    const doc = b.dom.window.document;
    b.raid.newGame(0); doc.querySelector('#menu-btn').click();
    const state = JSON.stringify(b.raid.state), saved = raidStorage(b.dom.window);
    const imgs = [...doc.querySelectorAll('#board img')];
    doc.querySelector('#menu-updates').click();
    assert.equal(updateLayer(b).hidden, false);
    b.raid.tryExtendChain(0); b.raid.tryExtendChain(1); b.raid.tryExtendChain(2);
    b.raid.resolveChain(); b.raid.activateSkill('teleport');
    assert.equal(JSON.stringify(b.raid.state), state);
    acknowledgeUpdate(b);
    assert.deepEqual(raidStorage(b.dom.window), saved);
    assert.equal(JSON.stringify(b.raid.state), state);
    assert.deepEqual([...doc.querySelectorAll('#board img')], imgs);
    assert.equal(doc.activeElement, doc.querySelector('#menu-updates'));
    assert.equal(doc.querySelector('#menu-modal').classList.contains('show'), true);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

for (const legacy of [false, true]) for (const kind of ['level', 'gold', 'armor']) test(`magitech update notice: ${legacy ? 'released v1' : 'v2'} ${kind} checkpoint stays untouched until Continue and keeps mandatory offers/draft/RNG`, async () => {
  let b = await openMagitech();
  try {
    if (kind === 'level') { b.raid.state.hero.xp = 100; b.raid.checkLevelUp(); b.dom.window.document.querySelectorAll('.lv-card')[1].click(); }
    else if (kind === 'gold') { b.raid.state.hero.gold = 100; b.raid.checkGoldBox(); }
    else { b.raid.state.upgradeBar = 100; b.raid.checkUpgradeBar(); }
    assert.equal(b.raid.saveRun(), true);
    const key = magitechKey('raid:activeRun'), saved = raidStorage(b.dom.window);
    if (legacy) saved[key] = JSON.stringify(releasedMagitechCheckpoint(JSON.parse(saved[key])));
    saved[updatesKey] = 'previous build'; delete saved[updatesReleaseKey];
    const raw = saved[key], expected = JSON.parse(raw); b.dom.window.close();
    b = await openMagitech({ saved, start: false, dismissUpdates: false });
    const doc = b.dom.window.document;
    assert.equal(updateLayer(b).hidden, false); assert.equal(b.raid.state, null);
    doc.querySelector('#picker-resume').click(); assert.equal(b.raid.state, null);
    assert.equal(b.dom.window.localStorage.getItem(key), raw);
    acknowledgeUpdate(b);
    assert.equal(b.raid.state, null); assert.equal(b.dom.window.localStorage.getItem(key), raw);
    doc.querySelector('#picker-resume').click();
    assert.equal(b.raid.state.pendingModal, kind);
    const actual = JSON.parse(b.dom.window.localStorage.getItem(key));
    for (const name of ['version','region','combat','rng','menu','next','arrivals']) assert.deepEqual(actual[name], expected[name], name);
    if (kind === 'level') assert.deepEqual([...b.raid.state.levelDraft], [1]);
    const state = JSON.stringify(b.raid.state), checkpoint = b.dom.window.localStorage.getItem(key);
    doc.querySelector('#menu-updates').click();
    assert.equal(updateLayer(b).hidden, true, 'manual history cannot cover a mandatory choice');
    assert.equal(JSON.stringify(b.raid.state), state);
    assert.equal(b.dom.window.localStorage.getItem(key), checkpoint);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech update notice: opening/closing at startup does not resume an in-flight saved chain or consume its 420/550ms steps', async () => {
  let b = await openMagitech();
  try {
    b.raid.state.board = Array.from({ length: 36 }, () => ({ type: 'coin' }));
    for (const idx of [0,1,2]) b.raid.tryExtendChain(idx);
    b.raid.resolveChain(); b.raid.saveRun();
    const saved = raidStorage(b.dom.window), key = magitechKey('raid:activeRun');
    assert.equal(JSON.parse(saved[key]).next.phase, 'match-chain');
    saved[updatesKey] = 'previous build'; delete saved[updatesReleaseKey]; b.dom.window.close();
    b = await openMagitech({ saved, start: false, dismissUpdates: false });
    await new Promise(resolve => setTimeout(resolve, 1000));
    assert.equal(b.raid.state, null); assert.equal(b.dom.window.localStorage.getItem(key), saved[key]);
    acknowledgeUpdate(b);
    assert.equal(b.raid.state, null); assert.equal(b.dom.window.localStorage.getItem(key), saved[key]);
    b.dom.window.document.querySelector('#picker-resume').click();
    await until(() => b.raid.state.turn === 1 && !b.raid.state.resolving);
    assert.equal(b.raid.state.chainCount, 1); assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech update notice: Telegram Back dismisses this layer first, never closes the app or starts/restores a run', async () => {
  const stub = raidTelegramStub();
  const b = await openMagitech({ start: false, dismissUpdates: false, url: telegramRaidUrl, setup(w) { w.Telegram = { WebApp: stub.tg }; } });
  try {
    assert.equal(updateLayer(b).hidden, false);
    assert.equal(stub.calls.filter(call => call === 'back:show').length, 1);
    stub.back();
    assert.equal(updateLayer(b).hidden, true); assert.equal(b.raid.state, null);
    assert.equal(b.dom.window.localStorage.getItem(magitechAccountKey(701, 'raid:updatesSeenBuild')), updateBuild(b));
    assert.equal(stub.calls.includes('close'), false);
    assert.equal(stub.calls.at(-1), 'back:hide');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech update notice: manual Telegram Back is read-only and returns to its opener instead of cancelling the underlying game view', async () => {
  const stub = raidTelegramStub();
  const b = await openMagitech({ url: telegramRaidUrl, setup(w) { w.Telegram = { WebApp: stub.tg }; } });
  try {
    const doc = b.dom.window.document;
    doc.querySelector('#menu-btn').click();
    const state = JSON.stringify(b.raid.state), saved = raidStorage(b.dom.window);
    doc.querySelector('#menu-updates').click(); assert.equal(updateLayer(b).hidden, false);
    stub.back();
    assert.equal(updateLayer(b).hidden, true); assert.equal(JSON.stringify(b.raid.state), state);
    assert.deepEqual(raidStorage(b.dom.window), saved);
    assert.equal(doc.querySelector('#menu-modal').classList.contains('show'), true);
    assert.equal(doc.activeElement, doc.querySelector('#menu-updates'));
    assert.equal(stub.calls.includes('close'), false); assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech update notice: next-run location survives a manual picker history visit without starting or saving a run', async () => {
  const b = await openMagitech({ start: false });
  try {
    const doc = b.dom.window.document;
    doc.querySelector('.picker-card-btn:not(.locked)').click(); doc.querySelector('.mech-go-button').click();
    doc.querySelector('button[data-raid-region="water"]').click(); doc.querySelector('#region-back-button').click();
    const saved = raidStorage(b.dom.window);
    doc.querySelector('#picker-updates').click(); assert.equal(updateLayer(b).hidden, false);
    doc.querySelector('button[data-raid-region="fire"]').click();
    assert.equal(doc.documentElement.dataset.raidRegion, 'water');
    assert.equal(b.raid.state, null);
    acknowledgeUpdate(b);
    assert.equal(doc.documentElement.dataset.raidRegion, 'water');
    assert.deepEqual(raidStorage(b.dom.window), saved);
    assert.equal(doc.activeElement, doc.querySelector('#picker-updates'));
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech update notice: a compatibility click from the opening gesture cannot acknowledge the popup; its own pointer/keyboard actions still work', async () => {
  const b = await openMagitech({ start: false, dismissUpdates: false });
  try {
    const doc = b.dom.window.document, close = doc.querySelector('#updates-close');
    const compatibilityClick = () => close.dispatchEvent(new b.dom.window.MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    compatibilityClick(); assert.equal(updateLayer(b).hidden, false);
    assert.equal(b.dom.window.localStorage.getItem(updatesKey), null);
    raidPointer(b.dom.window, close, 'pointerdown'); raidPointer(b.dom.window, close, 'pointercancel');
    compatibilityClick(); assert.equal(updateLayer(b).hidden, false);
    raidPointer(b.dom.window, close, 'pointerdown');
    close.dispatchEvent(new b.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    assert.equal(updateLayer(b).hidden, true);
    doc.querySelector('#picker-updates').click();
    compatibilityClick(); assert.equal(updateLayer(b).hidden, false, 'a previous opening cannot arm the next one');
    raidPointer(b.dom.window, close, 'pointerdown'); compatibilityClick();
    assert.equal(updateLayer(b).hidden, true);
    assert.equal(b.dom.window.localStorage.getItem(updatesKey), updateBuild(b));
    assert.equal(b.raid.state, null); assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech special details: touch compatibility click cannot immediately dismiss a newly opened portrait; an explicit close is still free', async () => {
  const b = await openMagitech();
  try {
    const doc = b.dom.window.document;
    b.raid.showSkullModal(b.raid.makeSkull(false, true, 22));
    const close = doc.querySelector('#modal-body .btn'), state = JSON.stringify(b.raid.state);
    close.dispatchEvent(new b.dom.window.MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    assert.equal(b.raid.state.pendingModal, 'skull'); assert.equal(JSON.stringify(b.raid.state), state);
    raidPointer(b.dom.window, close, 'pointerdown');
    close.dispatchEvent(new b.dom.window.MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    assert.equal(b.raid.state.pendingModal, null); assert.equal(b.raid.state.turn, 0);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});


for (const region of ['fire', 'air', 'earth', 'water']) test(`magitech complete catalogue: ${region} Lich keeps its own art in details, phylactery, Continue and revival`, async () => {
  for (const version of [1]) {
    let b = await orbFixture({ region, reduced: true }), r = b.raid;
    const savedRun = () => JSON.parse(b.dom.window.localStorage.getItem(magitechKey('raid:activeRun')));
    try {
      showOrbFixture(b, idx => idx === 0
        ? { type: 'skull', skull: Object.assign(r.makeSkull(false, true, 32), { atk: 0, def: 0, hp: 1, maxHp: 1 }) }
        : { type: 'coin' });
      if (version !== 4) {
        // Explicit legacy fixture ONLY. Genuine released-v1 runtime remains a
        // separate native check, not this test-only metadata conversion.
        const saved = raidStorage(b.dom.window), key = magitechKey('raid:activeRun');
        const raw = JSON.parse(saved[key]);
        if (version === 2) { raw.version = 2; raw.combat.rules = 'elements-v1'; delete raw.combat.affinity; }
        if (version === 3) { raw.version = 3; raw.combat.rules = 'elements-retune-v1'; delete raw.combat.affinity; }
        saved[key] = JSON.stringify(version === 1 ? releasedMagitechCheckpoint(raw) : raw);
        b.dom.window.close();
        b = await openMagitech({ saved, start: false, setup(w) { orbAnimationHarness(w, { reduced: true }); } });
        r = b.raid; assert.equal(r.resumeSavedRun(), true);
      }
      let doc = b.dom.window.document;
      const portrait = `${region}_special_32`, art = b.dom.window.RAID_MONSTER_ART[portrait];
      assert.ok(art, 'Lich must not be a shared fallback');
      const image = doc.querySelector('.cell[data-idx="0"] img.skull-art');
      assert.equal(image.dataset.portrait, portrait); assert.ok(image.src.endsWith(art));
      const before = savedRun(); assert.equal(before.version, version);
      r.showSkullModal(r.state.board[0].skull);
      assert.equal(doc.querySelector('.skull-feat-art').dataset.portrait, portrait);
      assert.ok(doc.querySelector('.skull-feat-art').src.endsWith(art));
      assert.match(doc.querySelector('#modal-title').textContent, /ЛИЧ/);
      assert.match(doc.querySelector('.skull-feat-list').textContent, /филактер/i);
      doc.querySelector('#modal-body .btn').click();
      await new Promise(resolve => b.dom.window.setTimeout(resolve, 120));
      assert.equal(doc.querySelector('.cell[data-idx="0"] img.skull-art'), image);
      assert.deepEqual(savedRun().rng, before.rng);
      assert.deepEqual(savedRun().combat, before.combat);
      r.hitSkullAt(0, 100000, { direct: true });
      assert.equal(r.state.board[0].skull.phylactery, true);
      assert.equal(r.state.skullsKilled, 0); assert.equal(r.state.specialsKilled, 0);
      assert.equal(r.saveRun(), true); assert.equal(r.resumeSavedRun(), true);
      assert.match(doc.querySelector('.cell[data-idx="0"] img.phylactery-art').src, /lich_phylactery\.webp/);
      const checkpoint = savedRun(), saved = raidStorage(b.dom.window);
      b.dom.window.close();
      b = await openMagitech({ saved, start: false, setup(w) { orbAnimationHarness(w, { reduced: true }); } });
      r = b.raid; doc = b.dom.window.document; assert.equal(r.resumeSavedRun(), true);
      const resumed = savedRun(); assert.equal(resumed.version, version);
      for (const key of ['region', 'rng', 'combat']) assert.deepEqual(resumed[key], checkpoint[key]);
      assert.deepEqual(resumed.state.board, checkpoint.state.board);
      assert.match(doc.querySelector('.cell[data-idx="0"] img.phylactery-art').src, /lich_phylactery\.webp/);
      r.applySpecialAbilities();
      assert.equal(r.state.board[0].skull.phylactery, true, 'the existing one-step Lich delay stays intact');
      r.applySpecialAbilities();
      assert.equal(r.state.board[0].skull.phylactery, false);
      assert.equal(r.state.board[0].skull.type, 32);
      assert.equal(r.state.board[0].skull.element, version >= 2 ? region : undefined);
      assert.equal(r.saveRun(), true); assert.equal(r.resumeSavedRun(), true);
      assert.ok(doc.querySelector('.cell[data-idx="0"] img.skull-art').src.endsWith(art));
      assert.deepEqual(savedRun().combat, checkpoint.combat, 'revival does not reroll an element');
      assert.equal(savedRun().version, version);
      assert.deepEqual(b.errors, []);
    } finally { b.dom.window.close(); }
  }
});

// Approved A1: deterministic, explicitly confirmed recolouring; no fifth slot.
async function retuneFixture(options = {}) {
  const b = await orbFixture(options), r = b.raid;
  assert.equal(r.installSkillOption(r.prepareSkillOption('retune')), true);
  showOrbFixture(b, i => i === 1 ? { type: 'arrow', element: 'air' }
    : i === 2 ? { type: 'sword', element: 'earth', magicSword: true }
    : i === 4 ? { type: 'sword', element: 'water', broken: true }
    : i === 5 ? { type: 'sword', element: 'water', frozen: true }
    : i === 6 ? { type: 'coin' } : { type: 'sword', element: 'water' });
  return b;
}
const retuneRaw = b => b.dom.window.localStorage.getItem(magitechKey('raid:activeRun'));
const retunePick = (b, element, slots) => {
  const d = b.dom.window.document;
  d.querySelector(`[data-retune-element="${element}"]`).click();
  slots.forEach(i => d.querySelector(`.cell[data-idx="${i}"]`).click());
};
test('magitech smooth fall: a mass removal batches all final geometry reads before one shared monotone animation', async () => {
  const b=await orbFixture();
  try {
    showOrbFixture(b, i => ({type:i>=18 ? 'coin':'sword'}));
    const r=b.raid, h=b.dom.window.__orbTest;
    r.state.skills=['treasure']; r.state.skillLevels={treasure:1}; r.state.skillCooldowns={treasure:0};
    // An old frame timestamp must not be forced onto a new animation after a
    // long input task. WAAPI's pending-ready batch supplies the next frame.
    Object.defineProperty(b.dom.window.document,'timeline',{value:{currentTime:-10000}});
    const operations=[], proto=b.dom.window.Element.prototype, rect=proto.getBoundingClientRect, animate=proto.animate;
    proto.getBoundingClientRect=function(){operations.push('rect');return rect.call(this);};
    proto.animate=function(frames,options){if(this.dataset?.motion&&options?.duration>=180)operations.push('drop');return animate.call(this,frames,options);};
    h.created.length=0; r.activateSkill('treasure');
    const first=operations.indexOf('drop'),last=operations.lastIndexOf('drop');
    assert.ok(first>=0 && last>first);
    assert.ok(operations.filter(kind => kind === 'drop').length >= 18, 'mass removal animates all falling cells');
    const drops=h.created.filter(a => a.target.dataset.motion && a.options.duration>=180);
    assert.ok(drops.length>=18);
    for (const a of drops) {
      assert.equal(a.startTime,null,'do not backdate to the previous document.timeline frame');
      assert.equal(a.frames.length,2,'no stop/overshoot/squash restart before landing');
      assert.equal(a.options.easing,'cubic-bezier(.33,.07,.67,.40)','continuous gravity acceleration without mid-air braking');
      assert.match(a.frames.at(-1).transform,/^translate(?:3d)?\(0,0(?:,0)?\)$/);
    }
    const state=orbGameplay(b); h.finish(); assert.equal(orbGameplay(b),state);
  } finally { b.dom.window.close(); }
});

const chainWaveAnimations = b => b.dom.window.__orbTest.created.filter(a => a.frames.at(-1)?.transform === 'scale(.08)');

test('magitech chain wave: arrow-skipped resource, surviving enemy and backtracked tail never receive a false explosion', async()=>{
  const b=await orbFixture();
  try {
    const r=b.raid,survivor=Object.assign(r.makeSkull(false,false,0),{hp:99,maxHp:99,def:99,atk:0,enteredTurn:-1});
    showOrbFixture(b,i=>i===3?{type:'skull',skull:survivor}:{type:i===0?'arrow':i===1?'coin':'sword'});
    const originals=[0,1,2,3,9].map(i=>orbAt(b,i)),img=originals[3].querySelector('img');
    for(const i of [0,1,2,8,2,3])r.tryExtendChain(i);
    assert.deepEqual([...r.state.selected],[0,1,2,3]);r.resolveChain();
    await until(()=>chainWaveAnimations(b).length>0);
    const bursts=chainWaveAnimations(b);assert.equal(bursts.length,2);
    assert.equal(bursts.find(a=>a.target===originals[0]).options.delay,0);
    assert.equal(bursts.find(a=>a.target===originals[2]).options.delay,58);
    for(const n of [originals[1],originals[3],orbAt(b,8)])assert.ok(!bursts.some(a=>a.target===n));
    assert.equal(originals[3].querySelector('img'),img);assert.ok(originals[3].isConnected);
    assert.equal(r.state.hero.gold,0);assert.deepEqual(b.errors,[]);
  }finally{b.dom.window.close();}
});

test('magitech chain wave: collateral Kamikaze victims retain un-ordered bursts and do not overlap solid ghosts with the falling batch',async()=>{
  const b=await orbFixture();
  try {
    const r=b.raid,bomb=Object.assign(r.makeSkull(false,true,10),{hp:1,maxHp:1,def:0,atk:0,enteredTurn:-1});
    showOrbFixture(b,i=>i===2?{type:'skull',skull:bomb}:{type:i<2?'sword':'potion'});
    const path=[2,1,0],ordered=path.map(i=>orbAt(b,i)),extra=orbAt(b,3);
    for(const i of path)r.tryExtendChain(i);r.resolveChain();
    await until(()=>r.state.skullsKilled===1);
    const bursts=chainWaveAnimations(b);
    assert.deepEqual(ordered.map(n=>bursts.find(a=>a.target===n).options.delay),[0,58,116]);
    const collateral=bursts.find(a=>a.target===extra);assert.ok(collateral);assert.equal(collateral.options.delay,0);
    assert.equal(collateral.options.duration,240,'do not invent a selection order for area effects');
    for(const a of b.dom.window.__orbTest.created.filter(a=>a.target.dataset.motion)){
      const cellIdx = Number(a.target.closest('.cell')?.dataset.idx);
      const minStart = cellIdx % 6 === 3 ? 256 : cellIdx % 6 === 0 ? 247 : cellIdx % 6 === 1 ? 189 : 131;
      assert.ok(a.options.delay>=minStart-0.01);assert.ok(a.options.duration>=180);
    }
    assert.deepEqual(b.errors,[]);
  }finally{b.dom.window.close();}
});

test('magitech chain wave: reward modal defers visual reveal until chain explosions finish', async () => {
  const b = await orbFixture();
  try {
    const r = b.raid, doc = b.dom.window.document;
    showOrbFixture(b, i => ({ type: [24, 30, 31].includes(i) ? 'coin' : 'sword' }));
    r.state.hero.gold = 96;
    for (const i of [31, 30, 24]) r.tryExtendChain(i);
    r.resolveChain();
    await until(() => r.state.pendingModal === 'gold');
    const modal = doc.querySelector('#modal');
    assert.ok(modal.classList.contains('show'), 'modal state is active immediately for saves');
    assert.ok(modal.classList.contains('modal-deferred'), 'modal stays visually hidden while chain orbs burst');
    await until(() => !modal.classList.contains('modal-deferred'), 1500);
    assert.ok(modal.classList.contains('show') && !modal.classList.contains('modal-deferred'));
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech reduced motion: shows static chain hint and fresh cell highlight with zero animated orb nodes', async () => {
  const b = await orbFixture();
  try {
    const r = b.raid, doc = b.dom.window.document;
    const toggle = doc.querySelector('[data-raid-visual="animations"]');
    toggle.checked = false;
    toggle.dispatchEvent(new b.dom.window.Event('change', { bubbles: true }));
    showOrbFixture(b, i => ({ type: [24, 30, 31].includes(i) ? 'coin' : 'sword' }));
    for (const i of [31, 30, 24]) r.tryExtendChain(i);
    r.resolveChain();
    assert.equal(doc.querySelectorAll('.reduced-chain-hint').length, 1, 'static chain hint marks selected chain before settlement');
    assert.equal(doc.querySelectorAll('.orb-burst,[data-motion],.cell.pop').length, 0);
    await until(() => r.state.hero.gold >= 6);
    assert.equal(doc.querySelectorAll('.reduced-chain-hint').length, 0, 'chain hint clears on settlement');
    assert.ok(doc.querySelectorAll('.cell.cell-fresh').length >= 3, 'newly spawned tiles receive brief static highlight');
    assert.equal(doc.querySelectorAll('.orb-burst,[data-motion],.cell.pop').length, 0);
    await until(() => doc.querySelectorAll('.cell.cell-fresh').length === 0, 1000);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

for(const cancel of ['resize','reduced','hidden','restart'])test(`magitech chain wave: ${cancel} clears even not-yet-started bursts, with stale callbacks harmless`,async()=>{
  const b=await orbFixture();
  try {
    showOrbFixture(b,i=>({type:[24,30,31].includes(i)?'coin':'sword'}));
    for(const i of [31,30,24])b.raid.tryExtendChain(i);b.raid.resolveChain();
    await until(()=>b.raid.state.hero.gold===6);
    const stale=b.dom.window.__orbTest.created.filter(a=>a.playState==='running').map(a=>a.onfinish);
    assert.ok(chainWaveAnimations(b).some(a=>a.options.delay>0));
    const before=orbGameplay(b),w=b.dom.window;
    if(cancel==='resize')w.dispatchEvent(new w.Event('resize'));
    else if(cancel==='reduced')w.__orbTest.reduce(true);
    else if(cancel==='hidden'){Object.defineProperty(w.document,'visibilityState',{value:'hidden',configurable:true});w.document.dispatchEvent(new w.Event('visibilitychange'));}
    else b.raid.newGame(991);
    const after=orbGameplay(b),fresh=orbAt(b,0);if(cancel!=='restart')assert.equal(after,before);
    for(const fn of stale)fn?.();
    assert.equal(orbGameplay(b),after);assert.equal(orbAt(b,0),fresh);assert.ok(fresh.isConnected);
    assert.equal(w.document.querySelectorAll('.orb-burst,[data-motion],.primed').length,0);assert.deepEqual(b.errors,[]);
  }finally{b.dom.window.close();}
});

test('magitech chain wave: Rune interior has no invented gesture index; magic weight is still one physical burst', async()=>{
  const b=await orbFixture();
  try {
    const r=b.raid,path=[7,8,9,15,21,20,19,13];
    r.state.runeActive=1;
    showOrbFixture(b,i=>({type:path.includes(i)||i===14?'coin':'sword'}));
    const nodes=path.map(i=>orbAt(b,i)),inside=orbAt(b,14);
    for(const i of path)r.tryExtendChain(i);r.resolveChain();
    await until(()=>chainWaveAnimations(b).length===9);
    const bursts=chainWaveAnimations(b);
    assert.deepEqual(nodes.map(n=>bursts.find(a=>a.target===n).options.delay),path.map((_,i)=>i*49));
    const interior=bursts.find(a=>a.target===inside);assert.equal(interior.options.delay,0);assert.equal(interior.options.duration,240);
    b.dom.window.__orbTest.finish();await until(()=>!r.state.resolving);
    r.newGame(2718);showOrbFixture(b,i=>({type:'sword',...(i===0?{magicSword:true}:{})}));
    const magic=[0,1,2].map(i=>orbAt(b,i));b.dom.window.__orbTest.created.length=0;
    for(const i of [0,1,2])r.tryExtendChain(i);r.resolveChain();
    await until(()=>chainWaveAnimations(b).length>0);
    assert.deepEqual(magic.map(n=>chainWaveAnimations(b).find(a=>a.target===n).options.delay),[0,58,116],'magic ×5 is not five animation entries');
    assert.deepEqual(b.errors,[]);
  }finally{b.dom.window.close();}
});

test('magitech chain wave: a lethal Lich transforms on the same UID rather than exploding its still-living phylactery',async()=>{
  const b=await orbFixture();
  try{
    const r=b.raid,lich=Object.assign(r.makeSkull(false,true,32),{hp:1,maxHp:1,def:0,atk:0,enteredTurn:-1});
    showOrbFixture(b,i=>i===2?{type:'skull',skull:lich}:{type:'sword'});
    const alive=orbAt(b,2),img=alive.querySelector('img'),weapons=[orbAt(b,0),orbAt(b,1)];
    for(const i of [2,1,0])r.tryExtendChain(i);r.resolveChain();
    await until(()=>chainWaveAnimations(b).length===2);
    assert.equal(r.state.board.find(c=>c.type==='skull'&&c.skull.uid===lich.uid).skull.phylactery,true);
    assert.ok(alive.isConnected); assert.equal(alive.querySelector('img.phylactery-art')?.src.includes('lich_phylactery.webp'), true);
    assert.notEqual(alive.querySelector('img'), img, 'the same orb UID receives the phylactery sprite when its visual state changes');
    assert.ok(!chainWaveAnimations(b).some(a=>a.target===alive));
    assert.equal(chainWaveAnimations(b).find(a=>a.target===weapons[1]).options.delay,0);
    assert.equal(chainWaveAnimations(b).find(a=>a.target===weapons[0]).options.delay,58);
    assert.deepEqual(b.errors,[]);
  }finally{b.dom.window.close();}
});

test('magitech Lich preview: chain tip and tile highlight indicate phylactery transition once lethal damage is reached', async () => {
  const b = await orbFixture();
  try {
    const doc = b.dom.window.document, r = b.raid;
    const lich = Object.assign(r.makeSkull(false, true, 32), { hp: 8, maxHp: 8, def: 1, atk: 0, enteredTurn: -1 });
    const mob = Object.assign(r.makeSkull(false, false, 0), { hp: 4, maxHp: 4, def: 0, atk: 0, enteredTurn: -1 });
    showOrbFixture(b, i => i === 0 ? { type: 'skull', skull: lich } : i === 4 ? { type: 'skull', skull: mob } : { type: 'sword' });
    // 2 swords + Lich => damage 3 + 2*2 = 7 < 8 + 1 = 9: not enough for phylactery yet.
    for (const i of [0, 1, 2]) r.tryExtendChain(i);
    assert.equal(r.chainPreview().phylacteries.length, 0);
    assert.doesNotMatch(doc.querySelector('#chain-tip').textContent, /филактерий/);
    assert.equal(doc.querySelector('.cell[data-idx="0"]').classList.contains('phylactery-ready'), false);
    // Add 3rd sword => damage 3 + 3*2 = 9 >= 9: Lich transitions to phylactery.
    r.tryExtendChain(3);
    assert.equal(r.chainPreview().phylacteries.length, 1);
    assert.equal(r.chainPreview().lethals.length, 0, 'Lich phylactery transition still does not count as a rewarded kill');
    assert.match(doc.querySelector('#chain-tip').textContent, /Лич → филактерий/);
    assert.doesNotMatch(doc.querySelector('#chain-tip').textContent, /Убито 0\/1/);
    assert.equal(doc.querySelector('.cell[data-idx="0"]').classList.contains('phylactery-ready'), true);
    // Extending to an ordinary enemy shows both kill count and Lich phylactery transition.
    r.tryExtendChain(4);
    assert.match(doc.querySelector('#chain-tip').textContent, /Убито 1\/1 · Лич → филактерий/);
    assert.equal(doc.querySelector('.cell[data-idx="4"]').classList.contains('lethal'), true);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

for(const removed of [0,1])test(`magitech chain wave: ${removed} actual disappearances among three selected nodes handles survivors without an empty timing range`,async()=>{
  const b=await orbFixture();
  try{
    const r=b.raid,skulls=Array.from({length:3},()=>Object.assign(r.makeSkull(false,false,0),{hp:99,maxHp:99,def:99,atk:0,enteredTurn:-1}));
    showOrbFixture(b,i=>i<3&&!(removed===1&&i===0)?{type:'skull',skull:skulls[i]}:{type:'sword'});
    const original=[0,1,2].map(i=>orbAt(b,i));
    for(const i of [0,1,2])r.tryExtendChain(i);r.resolveChain();
    await until(()=>JSON.parse(retuneRaw(b)).next?.phase==='enemy');
    const bursts=chainWaveAnimations(b);assert.equal(bursts.length,removed);
    if(removed){assert.equal(bursts[0].target,original[0]);assert.equal(bursts[0].options.delay,0);assert.equal(bursts[0].options.duration,115);}
    for(const n of original.slice(removed))assert.ok(n.isConnected&&!bursts.some(a=>a.target===n));
    for(const a of b.dom.window.__orbTest.created.filter(a=>a.target.dataset.motion))assert.ok(Number.isFinite(a.options.delay)&&Number.isFinite(a.options.duration)&&a.options.duration>=180);
    assert.deepEqual(b.errors,[]);
  }finally{b.dom.window.close();}
});

test('magitech clean classic combat: new runs use pure damage, unified steel weapons, location enemies, and hide affinity/retune', async () => {
  const b = await orbFixture({ region: 'fire' });
  try {
    const r = b.raid, doc = b.dom.window.document;
    // No affinity controls in garage/picker and no retune in skill pool
    assert.equal(doc.querySelectorAll('.picker-affinity-field, .picker-affinity-note, .affinity-segments').length, 0);
    assert.equal(r.classSkillPool().includes('retune'), false);
    // Steel weapons have no data-element; enemies inherit location ('fire')
    const mob = Object.assign(r.makeSkull(false, false, 0), { hp: 7, maxHp: 7, def: 0, atk: 0, enteredTurn: -1 });
    showOrbFixture(b, i => i === 0 ? { type: 'skull', skull: mob } : { type: 'sword' });
    assert.equal(orbAt(b, 1).hasAttribute('data-element'), false, 'swords use unified steel look');
    assert.equal(orbAt(b, 0).dataset.element, 'fire', 'enemies match the chosen location');
    // Pure classic damage: baseDamage (3) + 2 swords * weaponDamage (2) = 7 exact lethal
    for (const i of [0, 1, 2]) r.tryExtendChain(i);
    assert.equal(r.chainPreview().damage, 7);
    assert.equal(r.chainPreview().lethals.length, 1);
    assert.equal(doc.querySelector('#region-launch-label').textContent, 'В бой · Кузня');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

// V0 preferences are local presentation metadata, never a checkpoint/migration.
const visualKey = magitechKey('raid:visualPreferences');
function visualToggle(b, key, value, scope = 'menu') {
  const input = b.dom.window.document.querySelector(`#${scope}-visual [data-raid-visual="${key}"]`);
  assert.ok(input, `visible preference control: ${scope}/${key}`);
  input.checked = value;
  input.dispatchEvent(new b.dom.window.Event('change', { bubbles: true }));
}
const visualRecord = (shells, animations) => JSON.stringify({ version: 1, shells, animations });

test('magitech visual settings: exactly two independent choices, old appearance by default, no eager storage writes', async () => {
  const b = await openMagitech({ start: false });
  try {
    const d = b.dom.window.document;
    for (const scope of ['picker', 'menu']) {
      const inputs = [...d.querySelectorAll(`#${scope}-visual input[data-raid-visual]`)];
      assert.deepEqual(inputs.map(n => n.dataset.raidVisual), ['shells', 'animations']);
      assert.ok(inputs.every(n => n.type === 'checkbox' && n.checked && n.labels.length));
    }
    assert.equal(d.documentElement.dataset.raidShell, 'on'); assert.equal(d.documentElement.dataset.raidMotion, 'on');
    assert.equal(b.dom.window.localStorage.getItem(visualKey), null);
    assert.equal(b.raid.state, null); assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

for (const shells of [true, false]) for (const animations of [true, false]) test(`magitech visual settings: ${shells}/${animations} retains chain, sockets, objects, images, semantics, RNG and raw saves`, async () => {
  const b = await orbFixture();
  try {
    const r = b.raid, d = b.dom.window.document;
    showOrbFixture(b, i => i === 8 ? { type: 'skull', skull: Object.assign(r.makeSkull(true), { atk: 0, hp: 99, maxHp: 99, countdown: 3 }) }
      : { type: 'sword', ...(i === 9 ? { frozen: true } : i === 10 ? { broken: true } : i === 11 ? { burn: true } : i === 12 ? { explosive: true } : {}) });
    [0, 1, 2].forEach(i => r.tryExtendChain(i));
    const state = JSON.stringify(r.state), raw = retuneRaw(b), marker = b.dom.window.localStorage.getItem(updatesKey);
    const objects = [...r.state.board], sockets = [...d.querySelectorAll('#board .cell')], orbs = sockets.map(n => n.firstElementChild);
    const images = orbs.map(n => n.querySelector('img')), labels = sockets.map(n => n.getAttribute('aria-label'));
    visualToggle(b, 'shells', shells); visualToggle(b, 'animations', animations);
    assert.equal(d.documentElement.dataset.raidShell, shells ? 'on' : 'off');
    assert.equal(d.documentElement.dataset.raidMotion, animations ? 'on' : 'off');
    assert.equal(JSON.stringify(r.state), state); assert.equal(retuneRaw(b), raw); assert.equal(b.dom.window.localStorage.getItem(updatesKey), marker);
    assert.equal(b.dom.window.localStorage.getItem(visualKey), visualRecord(shells, animations));
    objects.forEach((c, i) => {
      assert.equal(r.state.board[i], c); assert.equal(d.querySelector(`.cell[data-idx="${i}"]`), sockets[i]);
      assert.equal(orbAt(b, i), orbs[i]); assert.equal(orbs[i].querySelector('img'), images[i]);
      assert.equal(sockets[i].getAttribute('aria-label'), labels[i]);
    });
    for (const key of ['shells', 'animations']) assert.equal(d.querySelector(`#picker-visual-panel [data-raid-visual="${key}"]`).checked, key === 'shells' ? shells : animations);
    assert.equal(d.querySelectorAll('.cell.selected').length, 3); assert.ok(d.querySelector('#chain-line').children.length);
    assert.equal(b.dom.window.getComputedStyle(orbs[8].querySelector('.skull-badge')).display, 'block');
    assert.notEqual(b.dom.window.getComputedStyle(orbs[9].querySelector('.orb-ice')).opacity, '0');
    assert.notEqual(b.dom.window.getComputedStyle(orbs[10].querySelector('.orb-crack')).opacity, '0');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech visual settings: OS reduced motion overrides only effective motion and manual on never defeats it', async () => {
  const b = await orbFixture();
  try {
    const d = b.dom.window.document, h = b.dom.window.__orbTest, raw = retuneRaw(b);
    h.reduce(true);
    assert.equal(d.documentElement.dataset.raidMotion, 'off');
    assert.equal(d.querySelector('[data-raid-visual="animations"]').checked, true);
    assert.match(d.querySelector('[data-raid-motion-note]').textContent, /систем|устройств/i);
    assert.equal(d.querySelector('[data-raid-motion-note]').hidden, false);
    visualToggle(b, 'animations', false); h.reduce(false);
    assert.equal(d.documentElement.dataset.raidMotion, 'off');
    visualToggle(b, 'animations', true); assert.equal(d.documentElement.dataset.raidMotion, 'on');
    assert.equal(retuneRaw(b), raw); assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech visual settings: cancelling an active ordered wave finishes only visuals, never a phase or reward continuation', async () => {
  const held = [];
  const b = await openMagitech({ start: false, setup(w) {
    orbAnimationHarness(w);
    const timeout = w.setTimeout.bind(w);
    w.setTimeout = (fn, delay, ...args) => {
      if ((delay === 420 && held.length === 0) || (delay >= 550 && delay <= 1500 && held.length === 1)) { held.push({ delay, fn: () => fn(...args) }); return timeout(() => {}, 100000); }
      return timeout(fn, delay, ...args);
    };
  } });
  try {
    b.dom.window.document.querySelector('.picker-card-btn:not(.locked)').click(); b.raid.newGame(2718);
    showOrbFixture(b, i => ({ type: i < 3 ? 'coin' : 'sword' }));
    [2, 1, 0].forEach(i => b.raid.tryExtendChain(i)); b.raid.resolveChain();
    assert.equal(held.length, 1); held[0].fn();
    assert.equal(held.length, 2);
    const h = b.dom.window.__orbTest, all = [...h.created], state = JSON.stringify(b.raid.state), raw = retuneRaw(b);
    assert.equal(chainWaveAnimations(b).length, 3); assert.ok(all.some(n => n.playState === 'running'));
    visualToggle(b, 'animations', false);
    assert.ok(all.every(n => n.playState === 'idle')); assert.equal(b.dom.window.document.querySelectorAll('.orb-burst,[data-motion],.primed').length, 0);
    assert.equal(JSON.stringify(b.raid.state), state); assert.equal(retuneRaw(b), raw);
    all.forEach(a => { a.onfinish?.(); a.oncancel?.(); });
    visualToggle(b, 'animations', true); assert.equal(h.created.length, all.length, 'no replay of ended effects');
    assert.equal(b.raid.state.turn, 0); assert.equal(held.length, 2);
    visualToggle(b, 'animations', false); held[1].fn(); assert.equal(b.raid.state.turn, 1);
    assert.equal(h.created.length, all.length); assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

for (const operation of ['getItem', 'setItem']) test(`magitech visual settings: denied ${operation} is session-only and never touches progress`, async () => {
  const b = await openMagitech({ start: false, setup(w) {
    const native = w.Storage.prototype[operation];
    w.Storage.prototype[operation] = function (key, ...args) {
      if (key === visualKey) throw Error('blocked visual metadata');
      return native.call(this, key, ...args);
    };
  } });
  try {
    const before = raidStorage(b.dom.window); visualToggle(b, 'animations', false, 'picker');
    assert.equal(b.dom.window.document.documentElement.dataset.raidMotion, 'off');
    const status = b.dom.window.document.querySelector('#picker-visual-panel [data-raid-visual-status]');
    if (operation === 'setItem') { assert.equal(status.hidden, false); assert.match(status.textContent, /не.*сохран|не.*запом|окн/i); }
    const after = raidStorage(b.dom.window); delete before[visualKey]; delete after[visualKey]; assert.deepEqual(after, before);
    assert.equal(b.raid.state, null); assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech visual settings: malformed/oversized/foreign metadata uses safe defaults without repairing storage or executing text', async () => {
  for (const raw of ['{bad', 'null', '[]', 'false', '"false"', '{"version":2,"shells":false,"animations":false}', '{"version":1,"shells":"false","animations":0}', '{"__proto__":{"animations":false},"version":1}', 'x'.repeat(1100)]) {
    const b = await openMagitech({ start: false, saved: { [visualKey]: raw } });
    try {
      const root = b.dom.window.document.documentElement;
      assert.equal(root.dataset.raidShell, 'on', raw); assert.equal(root.dataset.raidMotion, 'on', raw);
      assert.equal(b.dom.window.localStorage.getItem(visualKey), raw); assert.equal(b.raid.state, null); assert.deepEqual(b.errors, []);
    } finally { b.dom.window.close(); }
  }
});

test('magitech visual settings: reload and storage events change only this profile; classic, browser and each SDK ID stay separate', async () => {
  const sdk = localAccountSDK(1701), accountKey = magitechAccountKey(1701, 'raid:visualPreferences');
  const saved = { [visualKey]: visualRecord(false, false), 'raid:visualPreferences': 'classic', [magitechAccountKey(1702, 'raid:visualPreferences')]: visualRecord(false, false) };
  let b = await openMagitech({ start: false, saved, url: testerRaidUrl, setup(w) { w.Telegram = { WebApp: sdk }; } });
  try {
    const d = b.dom.window.document; assert.equal(d.documentElement.dataset.raidMotion, 'on');
    visualToggle(b, 'shells', false, 'picker'); const persisted = raidStorage(b.dom.window);
    for (const [key, value] of Object.entries(saved)) assert.equal(persisted[key], value);
    assert.equal(persisted[accountKey], visualRecord(false, true));
    b.dom.window.close(); b = await openMagitech({ start: false, saved: persisted, url: testerRaidUrl, setup(w) { w.Telegram = { WebApp: sdk }; } });
    assert.equal(b.dom.window.document.documentElement.dataset.raidShell, 'off');
    b.dom.window.localStorage.setItem(accountKey, visualRecord(true, false));
    b.dom.window.dispatchEvent(new b.dom.window.StorageEvent('storage', { key: accountKey, newValue: visualRecord(true, false) }));
    assert.equal(b.dom.window.document.documentElement.dataset.raidShell, 'on'); assert.equal(b.dom.window.document.documentElement.dataset.raidMotion, 'off');
    const before = raidStorage(b.dom.window); sdk.initDataUnsafe.user.id = 1702;
    visualToggle(b, 'animations', true); assert.deepEqual(raidStorage(b.dom.window), before);
    assert.equal(b.dom.window.document.querySelector('[data-raid-visual-status]').hidden, false); assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech visual settings: late SDK loads its own choices, unknown identity never copies browser or anonymous choices', async () => {
  const saved = { [visualKey]: visualRecord(false, false), [magitechAccountKey(1703, 'raid:visualPreferences')]: visualRecord(true, false) };
  const b = await openMagitech({ start: false, saved, url: testerRaidUrl });
  try {
    const d = b.dom.window.document; assert.equal(d.documentElement.dataset.raidMotion, 'on');
    visualToggle(b, 'shells', false, 'picker'); assert.deepEqual(raidStorage(b.dom.window), saved);
    b.dom.window.Telegram = { WebApp: localAccountSDK(1703) }; d.querySelector('script[src="https://telegram.org/js/telegram-web-app.js"]').onload();
    assert.equal(d.documentElement.dataset.raidShell, 'on'); assert.equal(d.documentElement.dataset.raidMotion, 'off');
    assert.deepEqual(raidStorage(b.dom.window), saved); assert.equal(b.raid.state, null); assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

for (const version of [1]) test(`magitech visual settings: reading/toggling before Continue v${version} never rewrites the run or frozen mech/pilot`, async () => {
  let b = await orbFixture();
  try {
    const key = magitechKey('raid:activeRun'), data = JSON.parse(retuneRaw(b));
    if (version === 2) { data.version = 2; data.combat.rules = 'elements-v1'; delete data.combat.affinity; }
    if (version === 3) { data.version = 3; data.combat.rules = 'elements-retune-v1'; delete data.combat.affinity; }
    const raw = JSON.stringify(version === 1 ? releasedMagitechCheckpoint(data) : data), saved = { ...raidStorage(b.dom.window), [key]: raw };
    b.dom.window.close(); b = await openMagitech({ start: false, saved });
    visualToggle(b, 'shells', false, 'picker'); visualToggle(b, 'animations', false, 'picker');
    assert.equal(retuneRaw(b), raw); assert.equal(b.raid.state, null);
    assert.equal(b.raid.resumeSavedRun(), true);
    const after = JSON.parse(retuneRaw(b)); assert.equal(after.version, version);
    assert.deepEqual(after.state.classConfig, data.state.classConfig); assert.deepEqual(after.rng, data.rng);
    assert.equal(Object.isFrozen(b.raid.state.classConfig), true); assert.equal(b.dom.window.document.documentElement.dataset.raidMotion, 'off');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech mech and pilot: current pilot details name the nemesis; changing next-run pilot cannot alter the frozen live pilot', async () => {
  const ids = ['adventurer', 'barbarian', 'mage', 'ranger', 'rogue', 'paladin', 'priest', 'raider', 'warrior', 'assassin'];
  const b = await openMagitech({ start: false, saved: { [magitechKey('raid:classLevels')]: JSON.stringify(Object.fromEntries(ids.map(id => [id, 10]))) } });
  try {
    const r = b.raid, d = b.dom.window.document;
    r.setSelectedClassId('warrior');
    const openPilot = () => {
      d.querySelector('.picker-card-btn[data-class-id="warrior"]').click();
      d.querySelector('.mech-detail-topic.pilot').click();
    };
    openPilot();
    const description = d.querySelector('.mech-detail-body .mech-detail-line');
    assert.match(description.textContent, /Пилот · Проломщик/);
    assert.match(description.textContent, /Смертный враг пилота — Хаотический/);
    const originalRace = r.getClassConfig('warrior').race;
    d.querySelector('.mech-pilot-arrow.next').click();
    d.querySelector('.mech-pilot-accept').click();
    const preparedRace = r.getClassConfig('warrior').race;
    assert.notEqual(preparedRace, originalRace);
    r.newGame(2718); const config = r.state.classConfig;
    assert.equal(r.clsRace(), preparedRace); assert.equal(Object.isFrozen(config), true);
    assert.equal(r.showClassPicker(), true); openPilot();
    d.querySelector('.mech-pilot-arrow.next').click(); d.querySelector('.mech-pilot-accept').click();
    assert.notEqual(r.getClassConfig('warrior').race, preparedRace);
    assert.equal(r.state.classConfig, config); assert.equal(r.clsRace(), preparedRace);
    const before = JSON.stringify(r.state), raw = retuneRaw(b), panel = d.createElement('div'); r.renderCharacterSummary(panel);
    const pilotNames = { Human: 'Наёмник', Elf: 'Биохимик', Dwarf: 'Проломщик', Sauren: 'Снабженец', Faun: 'Выживальщик', Orc: 'Штурмовик', Halfling: 'Бронник', Werewolf: 'Перехватчик', Dragonkin: 'Термит', Changeling: 'Тактик' };
    assert.match(panel.textContent, /Пилот/); assert.ok(panel.textContent.includes(pilotNames[preparedRace]));
    assert.match(panel.textContent, /Пассивы меха/); assert.match(panel.textContent, /Изъяны меха/);
    assert.equal(JSON.stringify(r.state), before); assert.equal(retuneRaw(b), raw); assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech visual settings: static recipient numbers expire without a RAF loop; sound choice stays independent', async () => {
  let made = 0;
  const b = await openMagitech({ saved: { [visualKey]: visualRecord(false, false) }, setup(w) {
    orbAnimationHarness(w);
    const raf = w.requestAnimationFrame.bind(w); w.requestAnimationFrame = fn => { made++; return raf(fn); };
  } });
  made = 0; // Ignore requestAnimationFrames used during initial garage setup.
  try {
    const d = b.dom.window.document, sound = d.querySelector('#sound-on').checked;
    b.raid.damageHero(3); const label = d.querySelector('#raid-effects .float-fx');
    assert.ok(label); assert.match(label.textContent, /3/); assert.equal(made, 0, 'static feedback requires no positioning frames');
    visualToggle(b, 'shells', true); assert.equal(made, 0); assert.equal(d.querySelector('#sound-on').checked, sound);
    await until(() => !d.querySelector('#raid-effects .float-fx'));
    assert.equal(made, 0); assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

// Direct board settings: a transient UI layer, never a reward/checkpoint/pause.
const gameSettings = b => b.dom.window.document.querySelector('#game-settings');
const openGameSettings = b => b.dom.window.document.querySelector('#settings-btn').click();
const closeGameSettings = b => b.dom.window.document.querySelector('#settings-close').click();
function settingsKey(b, key, extra = {}) {
  const w = b.dom.window;
  return w.document.activeElement.dispatchEvent(new w.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra }));
}

test('magitech haptics: combat feedback is immediate in Бой mode and off silences it', async () => {
  const calls = [];
  const b = await openMagitech({ start: false, setup(w) {
    w.Telegram = { WebApp: { HapticFeedback: {
      impactOccurred(kind) { calls.push(['impact', kind]); },
      selectionChanged() { calls.push(['selection']); },
      notificationOccurred(kind) { calls.push(['notification', kind]); },
    } } };
  } });
  try {
    const d = b.dom.window.document, radios = [...d.querySelectorAll('[name="haptics-combat"]')];
    radios.find(input => input.value === 'all').click();
    assert.deepEqual(calls, [['impact', 'soft']], 'the control itself gives immediate soft confirmation within the user gesture');
    b.raid.setSelectedClassId('adventurer'); b.raid.newGame(2718);
    const enemy = b.raid.makeSkull(false, true, 3); enemy.hp = enemy.maxHp = 20;
    b.raid.state.board[0] = { type: 'skull', skull: enemy };
    b.raid.hitSkullAt(0, 0, { direct: false });
    assert.deepEqual(calls, [['impact', 'soft'], ['impact', 'soft']], 'nonlethal hit emits soft impact in Бой mode');
    radios.find(input => input.value === 'off').click();
    b.raid.hitSkullAt(0, 0, { direct: false });
    assert.deepEqual(calls, [['impact', 'soft'], ['impact', 'soft']]);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech haptics: assistant mode (Помощник) stays quiet on ordinary hits/kills and signals helpful events', async () => {
  const calls = [];
  const b = await openMagitech({ start: false, setup(w) {
    w.Telegram = { WebApp: { HapticFeedback: {
      impactOccurred(kind) { calls.push(['impact', kind]); },
      selectionChanged() { calls.push(['selection']); },
      notificationOccurred(kind) { calls.push(['notification', kind]); },
    } } };
  } });
  try {
    const r = b.raid, d = b.dom.window.document;
    r.setSelectedClassId('adventurer'); r.newGame(2718);
    // Ordinary hit & ordinary kill stay completely silent in Помощник mode.
    r.state.board[0] = { type:'skull', skull:Object.assign(r.makeSkull(false), { hp:20, maxHp:20, def:0 }) };
    r.hitSkullAt(0, 1, { direct:false });
    r.state.board[0] = { type:'skull', skull:Object.assign(r.makeSkull(false), { hp:1, maxHp:1, def:0 }) };
    r.hitSkullAt(0, 100, { direct:false });
    assert.deepEqual(calls, [], 'ordinary hits and non-boss kills must not buzz in assistant mode');

    // Skill cooldown reaching 0 via enemy turn signals light skillReady haptic.
    r.state.turn = 2;
    r.state.skills = ['dazzle'];
    r.state.skillDurations.dazzle = 5;
    r.state.skillCooldowns.dazzle = 1;
    // Seed snapshot with turn=2, cd=1 by ending a turn with cd=2 -> 1 (silent), then 1 -> 0 (fires!).
    r.state.skillCooldowns.dazzle = 2;
    r.endEnemyTurn();
    assert.deepEqual(calls, [], 'cooldown 2->1 stays silent');
    r.endEnemyTurn();
    assert.deepEqual(calls, [['impact', 'light']], 'skill coming off cooldown (1->0) fires light assistant tap');

    // Higher-priority boss kill breaks through coalescing window with success notification.
    r.state.board[1] = { type:'skull', skull:Object.assign(r.makeSkull(true), { hp:1, maxHp:1, def:0 }) };
    r.hitSkullAt(1, 100, { direct:false });
    assert.deepEqual(calls, [['impact', 'light'], ['notification', 'success']], 'boss kill fires success notification');

    // Heavy incoming enemy attack fires warning notification.
    r.state.hero.hp = r.state.hero.maxHp;
    r.state.hero.armor = 0;
    r.state.board.fill({ type: 'coin' });
    r.state.board[0] = { type:'skull', skull:Object.assign(r.makeSkull(false), { hp:10, maxHp:10, def:0, atk: Math.ceil(r.state.hero.maxHp * 0.35), enteredTurn: 0 }) };
    r.enemyPhase();
    assert.ok(calls.some(([api, arg]) => api === 'notification' && arg === 'warning'), 'heavy enemy damage fires warning notification');

    assert.equal(d.querySelectorAll('.haptics-test, [data-haptic-test]').length, 0);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech haptics: enemy selection is silent in Помощник mode, responds in Бой mode, and respects off mode', async () => {
  const calls = [];
  const b = await openMagitech({ start: false, setup(w) {
    w.Telegram = { WebApp: { HapticFeedback: {
      selectionChanged() { calls.push('selection'); },
      impactOccurred(kind) { calls.push(['impact', kind]); },
    } } };
  } });
  try {
    const r = b.raid, w = b.dom.window, d = w.document;
    r.setSelectedClassId('adventurer'); r.newGame(2718);
    r.state.board[0] = { type:'skull', skull:r.makeSkull(false) };
    r.state.board[1] = { type:'skull', skull:r.makeSkull(false) };
    r.state.board[2] = { type:'sword' };
    const cell = i => d.querySelector(`.cell[data-idx="${i}"]`);
    // Default Помощник mode: silent while dragging over enemies.
    raidPointer(w, cell(0), 'pointerdown');
    assert.deepEqual(calls, [], 'default Помощник mode does not buzz when selecting enemies');
    raidPointer(w, w, 'pointercancel');

    // Switch to Бой (all) mode: enemy selection responds.
    d.querySelector('[name="haptics-combat"][value="all"]').click();
    calls.length = 0;
    raidPointer(w, cell(0), 'pointerdown');
    assert.deepEqual(calls, ['selection']);
    d.elementFromPoint = () => cell(2); raidPointer(w, w, 'pointermove');
    assert.deepEqual(calls, ['selection']);
    raidPointer(w, w, 'pointercancel');

    // Switch to off: silent.
    d.querySelector('[name="haptics-combat"][value="off"]').click();
    raidPointer(w, cell(0), 'pointerdown');
    assert.deepEqual(calls, ['selection']);
    raidPointer(w, w, 'pointercancel');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech haptics: browser fallback receives synchronous soft confirmation when the Telegram bridge rejects it', async () => {
  const calls = [];
  const b = await openMagitech({ start: false, setup(w) {
    Object.defineProperty(w.navigator, 'vibrate', { configurable: true, value(pattern) { calls.push(pattern); return true; } });
    w.Telegram = { WebApp: { HapticFeedback: { impactOccurred() { throw new Error('bridge unavailable'); } } } };
  } });
  try {
    const d = b.dom.window.document;
    d.querySelector('[name="haptics-garage"][value="all"]').click();
    assert.deepEqual(calls, [10]);
    d.querySelector('[name="haptics-menu"][value="off"]').click();
    assert.deepEqual(calls, [10]);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech gameplay settings: three existing toggles live in one labelled compact dialog, replacing sound in the three-action header', async () => {
  const b = await openMagitech({ start: false });
  try {
    const d = b.dom.window.document, layer = gameSettings(b), button = d.querySelector('#settings-btn');
    assert.ok(layer && button);
    assert.equal(layer.hidden, true); assert.equal(layer.getAttribute('role'), 'dialog');
    assert.equal(layer.getAttribute('aria-modal'), 'true'); assert.ok(d.getElementById(layer.getAttribute('aria-labelledby')));
    assert.equal(button.getAttribute('aria-haspopup'), 'dialog'); assert.equal(button.getAttribute('aria-controls'), layer.id);
    assert.equal(button.getAttribute('aria-expanded'), 'false');
    assert.deepEqual([...d.querySelectorAll('.brand-actions > *')].map(n => n.id), ['settings-btn','stats-btn','menu-btn']);
    const controls = [...layer.querySelectorAll('input')];
    assert.deepEqual(controls.filter(n => n.dataset.raidVisual).map(n => n.dataset.raidVisual), ['shells','animations']);
    assert.equal(d.querySelectorAll('#sound-on').length, 1);
    assert.ok(controls.filter(n => n.dataset.raidVisual).every(n => n.type === 'checkbox' && n.getAttribute('role') === 'switch' && n.checked && n.labels.length));
    assert.equal(controls.filter(n => n.matches('[data-raid-haptics]')).length, 3, 'vibration is a three-position radio switch, not a dropdown');
    assert.ok(controls.filter(n => n.matches('[data-raid-haptics]')).every(n => n.type === 'radio' && n.labels.length));
    assert.equal(d.querySelectorAll('#sound-on').length, 1);
    openGameSettings(b); assert.equal(layer.hidden, true, 'not a preparation/hidden-board settings route');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech gameplay settings: opening/closing changes no game object, selection, checkpoint, metadata or image', async () => {
  const b = await orbFixture();
  try {
    const d = b.dom.window.document, r = b.raid;
    showOrbFixture(b, () => ({ type:'sword' })); [0,1,2].forEach(i => r.tryExtendChain(i));
    const state = JSON.stringify(r.state), saved = raidStorage(b.dom.window), objects = [...r.state.board];
    const nodes = [...d.querySelectorAll('#board > .cell')], orbs = nodes.map(n=>n.firstElementChild), images = orbs.map(n=>n.querySelector('img'));
    for (let i=0;i<3;i++) {
      openGameSettings(b); assert.equal(gameSettings(b).hidden, false);
      assert.equal(d.querySelector('#settings-btn').getAttribute('aria-expanded'), 'true');
      assert.equal(d.querySelector('#menu-modal').classList.contains('show'), false);
      assert.equal(r.state.pendingModal, null); closeGameSettings(b);
      assert.equal(gameSettings(b).hidden, true); assert.equal(d.activeElement.id, 'settings-btn');
    }
    assert.equal(JSON.stringify(r.state), state); assert.deepEqual(raidStorage(b.dom.window), saved);
    nodes.forEach((n,i)=>{assert.equal(d.querySelector(`.cell[data-idx="${i}"]`),n);assert.equal(n.firstElementChild,orbs[i]);assert.equal(orbs[i].querySelector('img'),images[i]);assert.equal(r.state.board[i],objects[i]);});
    assert.equal(d.querySelectorAll('.cell.selected').length, 3); assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

for (const shells of [true,false]) for (const animations of [true,false]) test(`magitech gameplay settings: ${shells}/${animations} uses existing synchronized per-profile choices, not a new save format`, async () => {
  const b = await orbFixture();
  try {
    const d = b.dom.window.document, state = JSON.stringify(b.raid.state), raw = retuneRaw(b), seen = b.dom.window.localStorage.getItem(updatesKey);
    openGameSettings(b); visualToggle(b,'shells',shells,'game'); visualToggle(b,'animations',animations,'game');
    for (const scope of ['picker','menu','game']) for (const key of ['shells','animations']) assert.equal(d.querySelector(`#${scope}-visual [data-raid-visual="${key}"]`).checked,key==='shells'?shells:animations);
    assert.equal(d.documentElement.dataset.raidShell,shells?'on':'off'); assert.equal(d.documentElement.dataset.raidMotion,animations?'on':'off');
    assert.equal(b.dom.window.localStorage.getItem(visualKey),visualRecord(shells,animations));
    assert.equal(JSON.stringify(b.raid.state),state); assert.equal(retuneRaw(b),raw); assert.equal(b.dom.window.localStorage.getItem(updatesKey),seen);
    assert.equal(d.querySelector('#sound-on').checked,true); assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech gameplay settings: Escape and Tab belong to this layer; pre-existing inert/ARIA attributes are restored exactly', async () => {
  const b = await orbFixture();
  try {
    const d = b.dom.window.document, menu = d.querySelector('#menu-modal'), shell = d.querySelector('.shell');
    menu.setAttribute('inert',''); menu.setAttribute('aria-hidden','false'); shell.setAttribute('aria-hidden','false');
    openGameSettings(b); assert.equal(shell.hasAttribute('inert'),true); assert.equal(shell.getAttribute('aria-hidden'),'true');
    assert.ok(gameSettings(b).contains(d.activeElement));
    d.querySelector('#settings-close').focus(); settingsKey(b,'Tab',{shiftKey:true}); assert.ok(gameSettings(b).contains(d.activeElement));
    settingsKey(b,'Tab'); assert.equal(d.activeElement.id,'settings-close');
    d.querySelector('#menu-btn').focus(); assert.ok(gameSettings(b).contains(d.activeElement),'even synthetic focus cannot escape');
    assert.equal(settingsKey(b,'Escape'),false); assert.equal(gameSettings(b).hidden,true);
    assert.equal(menu.hasAttribute('inert'),true); assert.equal(menu.getAttribute('aria-hidden'),'false');
    assert.equal(shell.hasAttribute('inert'),false); assert.equal(shell.getAttribute('aria-hidden'),'false');
    assert.equal(d.activeElement.id,'settings-btn'); assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech gameplay settings: outside dismissal consumes the whole tap and never starts a chain, opens stats or activates a skill', async () => {
  const b = await orbFixture();
  try {
    const w = b.dom.window, d = w.document, r = b.raid;
    assert.equal(r.installSkillOption(r.prepareSkillOption('volley')),true);
    showOrbFixture(b, () => ({ type:'sword' })); const before=JSON.stringify(r.state),raw=retuneRaw(b);
    openGameSettings(b);
    // An old synthetic click, without a pointerdown in THIS popup session,
    // must not close a layer newly exposed by that old pointerup.
    gameSettings(b).dispatchEvent(new w.MouseEvent('click',{detail:1,bubbles:true,cancelable:true})); assert.equal(gameSettings(b).hidden,false);
    const cell=d.querySelector('.cell[data-idx="0"]'); raidPointer(w,cell,'pointerdown',41); raidPointer(w,cell,'pointerup',41);
    cell.dispatchEvent(new w.MouseEvent('click',{detail:1,bubbles:true,cancelable:true})); assert.equal(gameSettings(b).hidden,true);
    assert.equal(JSON.stringify(r.state),before); assert.equal(retuneRaw(b),raw);
    for (const selector of ['#stats-btn','#menu-btn','.skill']) {
      openGameSettings(b); d.querySelector(selector).click(); assert.equal(gameSettings(b).hidden,true);
      assert.equal(r.state.pendingModal,null); assert.equal(d.querySelector('#menu-modal').classList.contains('show'),false);
    }
    assert.equal(JSON.stringify(r.state),before); assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech gameplay settings: stale pointer close cannot dismiss a newer session and a non-primary touch cannot open during a board drag', async () => {
  const b = await orbFixture();
  try {
    const w=b.dom.window,d=w.document;
    showOrbFixture(b,()=>({type:'sword'})); raidDrag(b,11);
    raidPointer(w,d.querySelector('#settings-btn'),'pointerdown',12,{isPrimary:false}); d.querySelector('#settings-btn').click();
    assert.equal(gameSettings(b).hidden,true); assert.deepEqual(Array.from(b.raid.state.selected),[0,1,2]);
    raidPointer(w,w,'pointercancel',11);
    openGameSettings(b); const close=d.querySelector('#settings-close'); raidPointer(w,close,'pointerdown',13);
    settingsKey(b,'Escape'); openGameSettings(b);
    close.dispatchEvent(new w.MouseEvent('click',{detail:1,bubbles:true,cancelable:true})); assert.equal(gameSettings(b).hidden,false);
    raidPointer(w,close,'pointerdown',14); close.dispatchEvent(new w.MouseEvent('click',{detail:1,bubbles:true,cancelable:true})); assert.equal(gameSettings(b).hidden,true);
    assert.equal(b.raid.state.turn,0); assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech gameplay settings: an ongoing wave keeps original 420/550 waits and finishes enemy once with the popup still open', async () => {
  const b=await orbFixture();
  try {
    const w=b.dom.window,d=w.document,r=b.raid,held=[],timeout=w.setTimeout.bind(w);
    showOrbFixture(b,i=>({type:[31,30,24].includes(i)?'coin':'sword'}));
    w.setTimeout=(fn,delay,...args)=>{if(delay===420||delay===550){const id=timeout(()=>{},2147483647);held.push({delay,fn:()=>fn(...args)});return id;}return timeout(fn,delay,...args);};
    [31,30,24].forEach(i=>r.tryExtendChain(i));r.resolveChain();
    openGameSettings(b);assert.equal(gameSettings(b).hidden,false);assert.deepEqual(held.map(n=>n.delay),[420]);
    const state=JSON.stringify(r.state);visualToggle(b,'animations',false,'game');assert.equal(JSON.stringify(r.state),state);assert.equal(r.state.hero.gold,0);
    held[0].fn();assert.deepEqual(held.map(n=>n.delay),[420,550]);assert.equal(r.state.turn,0);
    held[1].fn();assert.equal(r.state.turn,1);assert.equal(gameSettings(b).hidden,false);
    assert.equal(d.querySelectorAll('#board > .cell').length,36);assert.deepEqual(b.errors,[]);
  }finally{b.dom.window.close();}
});

test('magitech gameplay settings: a newly due reward dismisses only the transient panel, restores background and focuses its real choices', async () => {
  const b=await orbFixture();
  try {
    const d=b.dom.window.document,r=b.raid;openGameSettings(b);assert.equal(gameSettings(b).hidden,false);
    r.state.hero.gold=100;r.checkGoldBox();assert.equal(gameSettings(b).hidden,true);assert.equal(r.state.pendingModal,'gold');
    assert.equal(d.querySelector('.shell').hasAttribute('inert'),false);assert.equal(d.querySelector('#modal').hasAttribute('inert'),false);
    assert.ok(d.querySelector('#modal-body').contains(d.activeElement));assert.equal(r.state.hero.gold,0,'the normal full-bar payment occurred once, not an extra settings charge');
    const choices=JSON.stringify(r.state.menuCandidates);openGameSettings(b);assert.equal(gameSettings(b).hidden,true);
    assert.equal(JSON.stringify(r.state.menuCandidates),choices);assert.deepEqual(b.errors,[]);
  }finally{b.dom.window.close();}
});

test('magitech gameplay settings: SDK Back closes settings before A1, returns to native Close at root and never closes the host', async () => {
  const stub=raidTelegramStub();
  const b=await openMagitech({url:testerRaidUrl,setup(w){w.Telegram={WebApp:stub.tg};}});
  try {
    const d=b.dom.window.document;assert.equal(stub.tg.BackButton.isVisible,false);
    openGameSettings(b);assert.equal(gameSettings(b).hidden,false);assert.equal(stub.tg.BackButton.isVisible,true);
    const state=JSON.stringify(b.raid.state),saved=raidStorage(b.dom.window);
    stub.back();assert.equal(gameSettings(b).hidden,true);assert.equal(stub.tg.BackButton.isVisible,false);
    assert.equal(JSON.stringify(b.raid.state),state);assert.deepEqual(raidStorage(b.dom.window),saved);assert.equal(d.activeElement.id,'settings-btn');
    assert.equal(stub.calls.includes('close'),false);assert.deepEqual(b.errors,[]);
  }finally{b.dom.window.close();}
});

for(const lifecycle of ['deactivated','hidden','pagehide'])test(`magitech gameplay settings: ${lifecycle} cannot leave an inert or stale popup after returning`,async()=>{
  const stub=raidTelegramStub(),b=await openMagitech({url:testerRaidUrl,setup(w){w.Telegram={WebApp:stub.tg};}});
  try{
    const w=b.dom.window,d=w.document;openGameSettings(b);assert.equal(gameSettings(b).hidden,false);
    if(lifecycle==='deactivated')stub.fire(lifecycle);
    else if(lifecycle==='pagehide')w.dispatchEvent(new w.Event('pagehide'));
    else {Object.defineProperty(d,'visibilityState',{value:'hidden',configurable:true});d.dispatchEvent(new w.Event('visibilitychange'));}
    assert.equal(gameSettings(b).hidden,true);assert.equal(d.querySelector('.shell').hasAttribute('inert'),false);
    assert.equal(d.querySelector('#settings-btn').getAttribute('aria-expanded'),'false');assert.equal(b.raid.state.turn,0);assert.deepEqual(b.errors,[]);
  }finally{b.dom.window.close();}
});

test('magitech gameplay settings: OS priority and failed-write notices reach the direct controls; reload sound remains its previous session-only default',async()=>{
  const b=await orbFixture();
  try{
    const w=b.dom.window,d=w.document,raw=retuneRaw(b);openGameSettings(b);w.__orbTest.reduce(true);
    assert.equal(d.querySelector('#game-settings [data-raid-motion-note]').hidden,false);
    visualToggle(b,'animations',true,'game');assert.equal(d.documentElement.dataset.raidMotion,'off');
    const set=w.Storage.prototype.setItem;w.Storage.prototype.setItem=function(key,...args){if(key===visualKey)throw Error('Denied prefs');return set.call(this,key,...args);};
    visualToggle(b,'shells',false,'game');const status=d.querySelector('#game-settings [data-raid-visual-status]');assert.equal(status.hidden,false);assert.match(status.textContent,/только в этом окне/);
    d.querySelector('#sound-on').click();assert.equal(d.querySelector('#sound-on').checked,false);
    closeGameSettings(b);openGameSettings(b);assert.equal(d.querySelector('#sound-on').checked,false);assert.equal(retuneRaw(b),raw);assert.deepEqual(b.errors,[]);
  }finally{b.dom.window.close();}
});

// Finished-run navigation must never be another way to start/surrender a run.
const defeatButton = (b, id) => b.dom.window.document.getElementById('gameover-' + id);
const defeatKey = (b, sdk = false) => sdk ? 'raid:magitech:tg:701:activeRun' : magitechKey('raid:activeRun');
async function finishMagitechRaid(b) {
  endBuiltRaid(b.raid);
  await until(() => b.raid.state.pendingModal === 'gameover');
  await new Promise(resolve => setTimeout(resolve, 40)); // terminal UI's ordinary queued save
}
for (const sdk of [false, true]) test(`magitech defeat exit: ${sdk ? 'Telegram' : 'browser'} returns to preparation without restart, resurrection, extra records or foreign writes`, async () => {
  const stub = raidTelegramStub(), foreign = { 'raid:activeRun': 'classic', 'raid:tg:701:history': 'classic account', 'raid:magitech:tg:702:activeRun': 'another account' };
  const b = await openMagitech({ saved: foreign, url: sdk ? testerRaidUrl : 'https://raid.test/', setup(w) { w.Telegram = { WebApp: stub.tg }; } });
  try {
    const r = b.raid, d = b.dom.window.document;
    await finishMagitechRaid(b);
    const state = r.state, frozen = JSON.stringify({ ...state, pendingModal: null }), saved = raidStorage(b.dom.window), selected = r.getSelectedClassId();
    const back = defeatButton(b, 'picker'), close = defeatButton(b, 'close');
    assert.ok(back); assert.equal(back.textContent, 'К выбору меха'); assert.ok(close);
    assert.equal(close.hidden, !sdk); assert.equal(d.activeElement, back);
    assert.equal(d.querySelector('#modal').getAttribute('aria-labelledby'), 'modal-title');
    assert.ok(d.querySelector('.gameover-actions').compareDocumentPosition(d.querySelector('.stats-grid')) & b.dom.window.Node.DOCUMENT_POSITION_FOLLOWING, 'exit actions come before the tall statistics');
    back.click(); back.click();
    assert.equal(d.querySelector('#class-picker').classList.contains('show'), true);
    assert.equal(d.querySelector('#modal').classList.contains('show'), false);
    assert.equal(d.activeElement.id, 'picker-title'); assert.equal(d.querySelector('#picker-resume').hidden, true);
    assert.equal(r.state, state); assert.equal(state.over, true); assert.equal(state.hero.hp, 0); assert.equal(state.pendingModal, null);
    assert.equal(JSON.stringify(state), frozen); assert.equal(r.getSelectedClassId(), selected);
    assert.deepEqual(raidStorage(b.dom.window), saved); assert.equal(r.savedRunInfo(), null);
    assert.equal(r.getLocalHistory().classes.adventurer.games, 1); assert.equal(stub.calls.includes('close'), false);
    if (sdk) { await until(() => !stub.tg.BackButton.isVisible); assert.equal(stub.tg.isClosingConfirmationEnabled, false); }
    else assert.deepEqual(stub.calls, []);
    for (const [key, raw] of Object.entries(foreign)) assert.equal(b.dom.window.localStorage.getItem(key), raw);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

for (const action of ['escape', 'sdk-back']) test(`magitech defeat exit: ${action} leaves the result, but nested records return to it first`, async () => {
  const stub = raidTelegramStub(), sdk = action === 'sdk-back';
  const b = await openMagitech({ url: sdk ? testerRaidUrl : 'https://raid.test/', setup(w) { w.Telegram = { WebApp: stub.tg }; } });
  try {
    const d = b.dom.window.document;
    await finishMagitechRaid(b);
    const records = [...d.querySelectorAll('#modal-body button')].find(n => n.textContent === 'Рекорды и статистика');
    records.focus(); records.click();
    const goBack = () => sdk ? stub.back() : d.activeElement.dispatchEvent(new b.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    goBack();
    assert.equal(d.querySelector('#history-modal').hidden, true); assert.equal(d.activeElement, records);
    assert.equal(b.raid.state.pendingModal, 'gameover');
    if (sdk) { await until(() => stub.tg.BackButton.isVisible); assert.equal(stub.tg.isClosingConfirmationEnabled, false); }
    goBack(); goBack();
    assert.equal(d.querySelector('#class-picker').classList.contains('show'), true); assert.equal(b.raid.state.over, true);
    assert.equal(b.raid.state.pendingModal, null); assert.equal(d.activeElement.id, 'picker-title');
    assert.equal(stub.calls.includes('close'), false); assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech defeat exit: Tab/focus stays on non-destructive result controls, background and old touch clicks cannot start a game', async () => {
  const b = await openMagitech();
  try {
    const w = b.dom.window, d = w.document;
    await finishMagitechRaid(b);
    const state = b.raid.state, back = defeatButton(b, 'picker'), restart = defeatButton(b, 'restart');
    const tab = shiftKey => d.activeElement.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true }));
    assert.equal(d.activeElement, back); tab(true); assert.equal(d.activeElement, restart);
    tab(false); assert.equal(d.activeElement, back);
    d.querySelector('#menu-btn').focus(); assert.equal(d.activeElement, back);
    d.querySelector('#menu-restart').click(); d.querySelector('.picker-card-btn:not(.locked)').click();
    assert.equal(b.raid.state, state); assert.equal(d.querySelector('#restart-modal').classList.contains('show'), false);
    back.dispatchEvent(new w.MouseEvent('click', { detail: 1, bubbles: true }));
    assert.equal(state.pendingModal, 'gameover', 'the old opening tap did not start on this exit');
    back.click();
    const pick = d.querySelector('.picker-card-btn:not(.locked)');
    pick.dispatchEvent(new w.MouseEvent('click', { detail: 1, bubbles: true }));
    assert.equal(b.raid.state, state, 'a synthesized click after dismissing results must not start the mech underneath');
    back.click(); restart.click(); defeatButton(b, 'close').click();
    assert.equal(b.raid.state, state); assert.equal(state.over, true); assert.equal(d.querySelector('#class-picker').classList.contains('show'), true);
    raidPointer(w, pick, 'pointerdown'); pick.dispatchEvent(new w.MouseEvent('click', { detail: 1, bubbles: true }));
    assert.equal(b.raid.state, state, 'a new gesture selects a mech without skipping its launch confirmation');
    d.querySelector('.mech-go-button').click(); d.querySelector('#region-emblem-launch').click();
    assert.notEqual(b.raid.state, state, 'confirming the new launch starts a fresh game');
    const next = b.raid.state; back.click(); restart.click();
    assert.equal(b.raid.state, next); assert.equal(next.over, false); assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech defeat exit: history quota preserves the terminal backup, pending warning and idempotent retry from preparation', async () => {
  const b = await openMagitech({ setup(w) {
    w.blockHistory = true;
    const set = w.Storage.prototype.setItem;
    w.Storage.prototype.setItem = function(key, value) { if (w.blockHistory && key === magitechKey('raid:history')) throw Error('Quota'); return set.call(this, key, value); };
  } });
  try {
    const w = b.dom.window, d = w.document;
    await finishMagitechRaid(b);
    const terminal = w.localStorage.getItem(defeatKey(b)), id = b.raid.state.historyId;
    assert.equal(JSON.parse(terminal).status, 'finished'); assert.match(d.querySelector('#run-history-status').textContent, /пока не записан/);
    defeatButton(b, 'picker').click();
    assert.equal(w.localStorage.getItem(defeatKey(b)), terminal); assert.equal(d.querySelector('#picker-history-status').hidden, false);
    launchMagitechMech(d);
    assert.equal(d.querySelector('#restart-modal').classList.contains('show'), true); assert.match(d.querySelector('#restart-confirm-text').textContent, /резервную запись/);
    d.querySelector('#restart-cancel').click(); assert.equal(b.raid.state.historyId, id);
    d.querySelector('#picker-history').click(); assert.equal(d.querySelector('#history-retry').hidden, false);
    w.blockHistory = false; d.querySelector('#history-retry').click(); d.querySelector('#history-retry').click();
    const history = w.localStorage.getItem(magitechKey('raid:history'));
    assert.equal(b.raid.getLocalHistory().classes.adventurer.games, 1); assert.equal(d.querySelector('#history-retry').hidden, true);
    d.querySelector('#history-close').click(); w.dispatchEvent(new w.Event('pagehide'));
    assert.equal(w.localStorage.getItem(defeatKey(b)), terminal); assert.equal(w.localStorage.getItem(magitechKey('raid:history')), history);
    assert.equal(b.raid.state.over, true); assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech defeat exit: Telegram Close with a saved terminal backup recovers failed history once after reopening, never Continue', async () => {
  let stub = raidTelegramStub(), b = await openMagitech({ url: testerRaidUrl, setup(w) {
    w.Telegram = { WebApp: stub.tg };
    const set = w.Storage.prototype.setItem;
    w.Storage.prototype.setItem = function(key, value) { if (key === 'raid:magitech:tg:701:history') throw Error('Quota'); return set.call(this, key, value); };
  } });
  try {
    await finishMagitechRaid(b);
    const close = defeatButton(b, 'close'); close.click(); close.click();
    assert.equal(stub.calls.filter(n => n === 'close').length, 1); assert.equal(close.disabled, true);
    assert.equal(b.dom.window.document.querySelector('#exit-modal').hidden, true);
    const saved = raidStorage(b.dom.window), terminal = saved[defeatKey(b, true)]; b.dom.window.close();
    stub = raidTelegramStub();
    b = await openMagitech({ start: false, saved, url: testerRaidUrl, setup(w) { w.Telegram = { WebApp: stub.tg }; } });
    assert.equal(b.raid.state, null); assert.equal(b.dom.window.document.querySelector('#picker-resume').hidden, true);
    assert.equal(b.raid.getLocalHistory().classes.adventurer.games, 1); assert.equal(b.raid.retryRunHistory(), true);
    assert.equal(b.raid.getLocalHistory().classes.adventurer.games, 1); assert.equal(b.dom.window.localStorage.getItem(defeatKey(b, true)), terminal);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

for (const cancel of ['button', 'escape', 'sdk-back']) test(`magitech defeat exit: a failed terminal write needs explicit close confirmation and ${cancel} restores the result`, async () => {
  const stub = raidTelegramStub();
  const b = await openMagitech({ url: testerRaidUrl, setup(w) { w.Telegram = { WebApp: stub.tg }; } });
  try {
    const w = b.dom.window, d = w.document, set = w.Storage.prototype.setItem;
    let blocked = true;
    w.Storage.prototype.setItem = function(key, value) { if (blocked && /:(activeRun|history)$/.test(key)) throw Error('Denied'); return set.call(this, key, value); };
    await finishMagitechRaid(b);
    const close = defeatButton(b, 'close'), state = b.raid.state;
    assert.equal(d.querySelector('#run-save-status').hidden, false); assert.match(d.querySelector('#run-save-status').textContent, /Не удалось сохранить/);
    close.focus(); close.click();
    assert.equal(d.querySelector('#exit-modal').hidden, false); assert.equal(d.activeElement.id, 'exit-cancel');
    assert.match(d.querySelector('#exit-confirm-text').textContent, /результат|Результат/);
    assert.equal(stub.calls.includes('close'), false);
    if (cancel === 'button') d.querySelector('#exit-cancel').click();
    else if (cancel === 'sdk-back') stub.back();
    else d.activeElement.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(d.querySelector('#exit-modal').hidden, true); assert.equal(d.activeElement, close);
    assert.equal(state.pendingModal, 'gameover'); assert.equal(state.over, true);
    if (cancel === 'button') {
      close.click(); d.querySelector('#exit-confirm').click(); d.querySelector('#exit-confirm').click(); close.click();
      assert.equal(stub.calls.filter(n => n === 'close').length, 1, 'explicit discard is one native request');
    } else {
      blocked = false; close.click();
      assert.equal(stub.calls.filter(n => n === 'close').length, 1); assert.equal(d.querySelector('#run-save-status').hidden, true);
      assert.equal(b.raid.getLocalHistory().classes.adventurer.games, 1);
    }
    assert.equal(b.raid.state, state); assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

for (const failure of ['missing', 'throwing']) test(`magitech defeat exit: ${failure} SDK close gives a visible result hint and usable mech exit`, async () => {
  const stub = raidTelegramStub({ overrides: { close: failure === 'missing' ? undefined : () => { throw Error('Unsupported'); } } });
  const b = await openMagitech({ url: testerRaidUrl, setup(w) { w.Telegram = { WebApp: stub.tg }; } });
  try {
    const d = b.dom.window.document;
    await finishMagitechRaid(b); defeatButton(b, 'close').click();
    assert.equal(d.querySelector('#run-telegram-status').hidden, false); assert.match(d.querySelector('#run-telegram-status').textContent, /закрытия.*Telegram/);
    assert.equal(defeatButton(b, 'close').disabled, false);
    defeatButton(b, 'picker').click(); assert.equal(d.querySelector('#class-picker').classList.contains('show'), true);
    assert.equal(b.raid.state.over, true); assert.equal(b.raid.getLocalHistory().classes.adventurer.games, 1); assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech defeat exit: late SDK exposes Close without rewriting or adopting the anonymous terminal result', async () => {
  const b = await openMagitech({ url: testerRaidUrl });
  try {
    const w = b.dom.window, d = w.document;
    await finishMagitechRaid(b);
    assert.equal(defeatButton(b, 'close').hidden, true);
    const state = b.raid.state, saved = raidStorage(w), stub = raidTelegramStub();
    w.Telegram = { WebApp: stub.tg }; d.querySelector('script[src]').onload();
    assert.equal(defeatButton(b, 'close').hidden, false); assert.equal(b.raid.state, state);
    assert.deepEqual(raidStorage(w), saved); assert.equal(b.raid.saveRun(), false);
    defeatButton(b, 'close').click(); assert.equal(d.querySelector('#exit-modal').hidden, false); assert.equal(stub.calls.includes('close'), false);
    d.querySelector('#exit-cancel').click(); defeatButton(b, 'picker').click();
    assert.equal(d.querySelector('#class-picker').classList.contains('show'), true); assert.deepEqual(raidStorage(w), saved); assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech defeat exit: returning and pagehide never overwrite a peer active checkpoint or a switched Telegram account', async () => {
  const stub = raidTelegramStub(), b = await openMagitech({ url: testerRaidUrl, setup(w) { w.Telegram = { WebApp: stub.tg }; } });
  try {
    const w = b.dom.window, key = defeatKey(b, true), peer = JSON.parse(w.localStorage.getItem(key));
    peer.state.historyId = 'run-peer-finished-ui'; peer.revision++;
    await finishMagitechRaid(b);
    const terminal = w.localStorage.getItem(key), history = w.localStorage.getItem('raid:magitech:tg:701:history'), active = JSON.stringify(peer);
    w.localStorage.setItem(key, active); w.dispatchEvent(new w.StorageEvent('storage', { key, oldValue: terminal, newValue: active, storageArea: w.localStorage }));
    assert.equal(b.raid.saveStatus.state, 'conflict');
    defeatButton(b, 'picker').click(); w.dispatchEvent(new w.Event('pagehide'));
    assert.equal(w.localStorage.getItem(key), active); assert.equal(w.localStorage.getItem('raid:magitech:tg:701:history'), history);
    stub.tg.initDataUnsafe.user.id = 702; w.dispatchEvent(new w.Event('pagehide'));
    assert.equal(w.localStorage.getItem(key), active); assert.equal(w.localStorage.getItem('raid:magitech:tg:702:activeRun'), null);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech defeat exit: an explicit retry still starts exactly once, old result controls cannot act on it', async () => {
  const b = await openMagitech();
  try {
    await finishMagitechRaid(b);
    const w = b.dom.window, d = w.document, old = b.raid.state, restart = defeatButton(b, 'restart'), back = defeatButton(b, 'picker');
    assert.match(restart.textContent, /Ещё раз/); restart.click(); restart.click(); back.click();
    assert.notEqual(b.raid.state, old); assert.equal(b.raid.state.over, false); assert.equal(b.raid.state.turn, 0);
    assert.equal(b.raid.getLocalHistory().classes.adventurer.games, 1); assert.equal(d.querySelector('#class-picker').classList.contains('show'), false);
    assert.equal(JSON.parse(w.localStorage.getItem(defeatKey(b))).status, 'active'); assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

for (const kind of ['level', 'gold', 'armor']) test(`magitech defeat exit: live ${kind} reward is not a finished run or a new surrender mechanism`, async () => {
  const stub = raidTelegramStub(), b = await openMagitech({ url: testerRaidUrl, setup(w) { w.Telegram = { WebApp: stub.tg }; } });
  try {
    const r = b.raid, d = b.dom.window.document;
    if (kind === 'level') { r.state.hero.xp = 100; r.checkLevelUp(); }
    else if (kind === 'gold') { r.state.hero.gold = 100; r.checkGoldBox(); }
    else { r.state.upgradeBar = 100; r.checkUpgradeBar(); }
    const before = JSON.stringify(r.state);
    assert.equal(defeatButton(b, 'picker'), null); assert.equal(r.showClassPicker(), false);
    d.querySelector('#modal').dispatchEvent(new b.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); stub.back();
    assert.equal(JSON.stringify(r.state), before); assert.equal(r.state.pendingModal, kind); assert.equal(r.state.over, false);
    assert.equal(stub.calls.includes('close'), false); assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

// Approved per-raid pilot affinity: existing class progression, never a preference.
const affinityRules = 'elements-affinity-v1';
const affinityCounter = { fire: 'water', air: 'fire', earth: 'air', water: 'earth' };
const affinitySelect = (b, id = 'adventurer') => {
  const radios = [...b.dom.window.document.querySelectorAll(`input[type="radio"][name="affinity-${id}"]`)];
  if (!radios.length) return null;
  return {
    get value() { return radios.find(input => input.checked)?.value || ''; },
    get options() { return radios; },
    get length() { return radios.length; },
    set value(value) { radios.forEach(input => { input.checked = input.value === value; }); },
    dispatchEvent(event) { const checked = radios.find(input => input.checked); return checked ? checked.dispatchEvent(event) : false; },
  };
};
async function affinityFixture({ level = 3, element = 'fire', id = 'adventurer', ...options } = {}) {
  const b = await openMagitech({ start: false, ...options, saved: { ...options.saved, [magitechKey('raid:classLevels')]: JSON.stringify({ [id]: level }) } });
  if (level >= 2) {
    const input = affinitySelect(b, id); assert.ok(input, 'a fresh per-run choice is visible before starting');
    input.value = element || ''; input.dispatchEvent(new b.dom.window.Event('change', { bubbles: true }));
  }
  b.raid.setSelectedClassId(id); b.raid.newGame(2718);
  return b;
}
const affinityCombat = b => JSON.parse(retuneRaw(b)).combat;
for (const host of ['Android APK', 'mobile WebView']) for (const profile of ['normal', 'lite']) {
  test(`magitech mobile motion CSS: ${host} ${profile} uses the built board and respects pauses`, async () => {
    const b = await orbFixture({ setup(w) {
      if (host === 'Android APK') w.RaidAndroid = {};
      else w.Telegram = { WebApp: { platform: 'android' } };
      Object.defineProperty(w.navigator, 'hardwareConcurrency', { value: profile === 'lite' ? 4 : 8, configurable: true });
      Object.defineProperty(w.navigator, 'deviceMemory', { value: 8, configurable: true });
    } });
    try {
      const tiles = [
        { type: 'sword' }, { type: 'shield' }, { type: 'coin' }, { type: 'potion' },
        { type: 'potion', acid: true }, { type: 'potion', explosive: true }, { type: 'arrow' },
        { type: 'sword', frozen: true }, { type: 'potion', frozen: true },
      ];
      showOrbFixture(b, i => tiles[i] || { type: 'shield' });
      b.dom.window.__orbTest.finish();
      const w = b.dom.window, doc = w.document, root = doc.documentElement, board = doc.querySelector('#board');
      const style = (idx, selector) => {
        const node = doc.querySelector(`.cell[data-idx="${idx}"] ${selector}`);
        assert.ok(node, `${idx}: ${selector} exists on the actual board`);
        return w.getComputedStyle(node);
      };
      assert.ok(root.classList.contains('mobile-webview'));
      assert.equal(root.classList.contains('android-app'), host === 'Android APK');
      assert.equal(root.dataset.raidPerf, profile === 'lite' ? 'lite' : undefined);
      for (const idx of [0, 6]) {
        assert.equal(style(idx, '.weapon-glint').display, 'none', 'hide the whole masked sheen, including its animated pseudo-element');
      }
      if (profile === 'normal') {
        assert.match(style(0, '.weapon-art').animation, /weapon-idle-sway/);
        assert.match(style(0, '.weapon-tip-sparkle').animation, /weapon-tip-twinkle/);
        assert.notEqual(style(0, '.weapon-tip-sparkle').display, 'none');
        assert.match(style(1, '.shield-texture').animation, /shield-idle-float/);
        assert.match(style(2, '.coin-3d').animation, /coin-axial-turn/);
        assert.match(style(3, '.potion-glass-sheen').animation, /potion-sheen-breathe/);
        assert.match(style(3, '.potion-sparkle').animation, /potion-sparkle-twinkle/);
        assert.match(style(4, '.potion-bubble').animation, /potion-bubble-rise/);
        assert.equal(style(7, '.weapon-art').animationPlayState, 'paused', 'frozen sword');
        assert.equal(style(8, '.potion-glass-sheen').animationPlayState, 'paused', 'frozen potion');
        board.classList.add('board-animating');
        for (const [idx, selector] of [[0, '.weapon-art'], [0, '.weapon-tip-sparkle'], [1, '.shield-texture'], [2, '.coin-3d'], [3, '.potion-glass-sheen'], [3, '.potion-sparkle'], [4, '.potion-bubble'], [5, '.potion-vessel'], [5, '.explosive-core-glow'], [5, '.explosive-ember']]) {
          assert.equal(style(idx, selector).animationPlayState, 'paused', `${selector} pauses during drops`);
        }
        board.classList.remove('board-animating');
        root.dataset.raidIdle = '1';
        assert.equal(style(0, '.weapon-art').animationPlayState, 'paused');
        assert.equal(style(3, '.potion-sparkle').animationPlayState, 'paused');
        doc.dispatchEvent(new w.Event('pointerdown', { bubbles: true }));
        assert.equal(root.dataset.raidIdle, undefined);
        assert.notEqual(style(0, '.weapon-art').animationPlayState, 'paused');
        visualToggle(b, 'animations', false);
        assert.equal(root.dataset.raidMotion, 'off');
        assert.equal(style(0, '.weapon-art').animation, 'none');
        visualToggle(b, 'animations', true);
        w.__orbTest.reduce(true);
        assert.equal(root.dataset.raidMotion, 'off', 'OS reduced motion wins over the enabled switch');
        assert.equal(style(3, '.potion-sparkle').animation, 'none');
      } else {
        for (const [idx, selector] of [[0, '.weapon-art'], [1, '.shield-texture'], [2, '.coin-3d'], [3, '.potion-glass-sheen'], [3, '.potion-sparkle']]) {
          assert.match(style(idx, selector).animation, /^none/, `${selector} is static in lite`);
        }
        assert.equal(style(0, '.weapon-tip-sparkle').display, 'none');
        assert.equal(style(4, '.potion-bubble').display, 'none');
      }
      assert.match(style(6, '.weapon-art').animation, /^none/, 'arrow stays static');
      assert.deepEqual(b.errors, []);
    } finally { b.dom.window.close(); }
  });
}

test('magitech mobile motion: a real coin chain pauses surviving item loops during gravity and resumes afterwards', async () => {
  const b = await orbFixture({ setup(w) {
    w.Telegram = { WebApp: { platform: 'android' } };
    Object.defineProperty(w.navigator, 'hardwareConcurrency', { value: 8, configurable: true });
  } });
  try {
    showOrbFixture(b, i => [24, 30, 31].includes(i) ? { type: 'coin' } : i === 1 ? { type: 'potion' } : { type: 'sword' });
    b.dom.window.__orbTest.finish();
    const w = b.dom.window, board = w.document.querySelector('#board');
    const sword = orbAt(b, 0).querySelector('.weapon-art'), potion = orbAt(b, 1).querySelector('.potion-sparkle');
    assert.ok(sword && potion);
    [24, 30, 31].forEach(i => b.raid.tryExtendChain(i));
    b.raid.resolveChain();
    await until(() => b.raid.state.hero.gold === 6 && board.classList.contains('board-animating'));
    assert.equal(w.getComputedStyle(sword).animationPlayState, 'paused');
    assert.equal(w.getComputedStyle(potion).animationPlayState, 'paused');
    w.__orbTest.finish();
    assert.equal(board.classList.contains('board-animating'), false);
    assert.notEqual(w.getComputedStyle(sword).animationPlayState, 'paused');
    assert.notEqual(w.getComputedStyle(potion).animationPlayState, 'paused');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

// Drive the actual built startup/FX paths with controlled frames rather than
// inferring phone performance from the speed of the test runner.
function mobilePerfHarness(w, { cores = 8, memory = 8, renderer = '', legacy = false, cached = false, canvas = false, clock = false } = {}) {
  let now = 100, nextFrame = 1, nextTimer = 1, hidden = false;
  const frames = new Map(), timers = new Map(), transforms = [];
  if (clock) {
    w.setTimeout = (fn, delay = 0, ...args) => {
      const id = nextTimer++;
      timers.set(id, { at: now + Math.max(0, Number(delay) || 0), fn: () => fn(...args) });
      return id;
    };
    w.clearTimeout = id => timers.delete(id);
  }
  function advance(ms) {
    const end = now + ms;
    if (clock) {
      for (let n = 0; n < 10000; n++) {
        const due = [...timers].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at || a[0] - b[0]);
        if (!due.length) { now = end; return; }
        const [id, timer] = due[0];
        timers.delete(id); now = timer.at; timer.fn();
      }
      throw new Error('Mobile performance timer loop did not settle');
    }
    now = end;
  }
  Object.defineProperty(w.navigator, 'userAgent', { value: 'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/132.0 Mobile Safari/537.36', configurable: true });
  Object.defineProperty(w.navigator, 'hardwareConcurrency', { value: cores, configurable: true });
  Object.defineProperty(w.navigator, 'deviceMemory', { value: memory, configurable: true });
  Object.defineProperty(w, 'devicePixelRatio', { value: 2, configurable: true });
  Object.defineProperty(w.performance, 'now', { value: () => now, configurable: true });
  Object.defineProperty(w.document, 'hidden', { get: () => hidden, configurable: true });
  Object.defineProperty(w.document, 'visibilityState', { get: () => hidden ? 'hidden' : 'visible', configurable: true });
  w.requestAnimationFrame = cb => { const id = nextFrame++; frames.set(id, cb); return id; };
  w.cancelAnimationFrame = id => frames.delete(id);
  const gradient = { addColorStop() {} };
  const ctx = new Proxy({ setTransform(...args) { transforms.push(args); } }, {
    get(target, key) {
      if (key in target) return target[key];
      if (key === 'createLinearGradient' || key === 'createRadialGradient') return () => gradient;
      return () => {};
    },
  });
  if (canvas) w.CanvasRenderingContext2D = function CanvasRenderingContext2D() {};
  w.HTMLCanvasElement.prototype.getContext = function (kind) {
    if ((kind === 'webgl' || kind === 'experimental-webgl') && renderer) return {
      RENDERER: 1,
      getExtension(name) { return name === 'WEBGL_debug_renderer_info' ? { UNMASKED_RENDERER_WEBGL: 2 } : null; },
      getParameter() { return renderer; },
    };
    if (kind === '2d' && canvas && this.id === 'board-fx-canvas') return ctx;
    return null;
  };
  if (legacy) w.sessionStorage.setItem('raid:perf:lite', '1');
  if (cached) w.sessionStorage.setItem('raid:perf:lite:v2', '1');
  w.__mobilePerf = {
    run(count, dt) {
      for (let i = 0; i < count; i++) {
        advance(dt);
        for (const id of [...frames.keys()]) {
          const cb = frames.get(id);
          if (cb) { frames.delete(id); cb(now); }
        }
      }
    },
    advance,
    input() { w.document.dispatchEvent(new w.Event('pointerdown', { bubbles: true })); },
    visibility(value) { hidden = value; w.document.dispatchEvent(new w.Event('visibilitychange')); },
    get frameCount() { return frames.size; },
    transforms,
  };
}

// Run the generated page with a real board, CSS, settings and Android/Telegram
// hooks; only time, frame delivery, GPU reporting and canvas are simulated.
async function mobileRecoveryFixture({ host = 'Android APK', ...options } = {}) {
  const b = await openMagitech({ start: false, setup(w) {
    if (host === 'Android APK') w.RaidAndroid = {};
    else w.Telegram = { WebApp: { platform: 'android' } };
    orbAnimationHarness(w);
    mobilePerfHarness(w, { clock: true, ...options });
  } });
  const w = b.dom.window, doc = w.document;
  doc.querySelector('.picker-card-btn:not(.locked)').click();
  b.raid.newGame(2718);
  doc.querySelector('#guide-close')?.click();
  showOrbFixture(b, i => ({ type: ['sword', 'shield', 'coin', 'potion'][i % 4] }));
  w.dispatchEvent(new w.Event('resize')); // End any decorative entry animations.
  assert.equal(doc.querySelector('#class-picker').classList.contains('show'), false);
  assert.ok(doc.querySelector('#board .weapon-art'));
  return b;
}

// Real Android chain with controlled frame delivery: verify the waiting phase,
// the single-pass refill, and the same gameplay/cleanup boundaries.
for (const [host, cores] of [['Android APK', 8], ['mobile WebView', 4]]) test(`magitech transition #133: ${host} delayed falls keep their first frame without rewriting it`, async () => {
  const b = await mobileRecoveryFixture({ host, cores, canvas: true });
  const w = b.dom.window, d = w.document, r = b.raid, h = w.__mobilePerf;
  const inner = Object.getOwnPropertyDescriptor(w.Element.prototype, 'innerHTML');
  const transform = Object.getOwnPropertyDescriptor(w.CSSStyleDeclaration.prototype, 'transform');
  const opacity = Object.getOwnPropertyDescriptor(w.CSSStyleDeclaration.prototype, 'opacity');
  try {
    const fill = i => ({ type: [24, 30, 31].includes(i) ? 'coin' : 'sword' });
    showOrbFixture(b, fill); w.dispatchEvent(new w.Event('resize'));
    const falling = orbAt(b, 18), survivors = [orbAt(b, 0), orbAt(b, 1)];
    const victims = [24, 30, 31].map(i => orbAt(b, i).dataset.orbId);
    let orbsBuilt = 0, separateCores = 0;
    Object.defineProperty(w.Element.prototype, 'innerHTML', { ...inner, set(value) {
      if (this.classList?.contains('raid-orb')) orbsBuilt++;
      if (this.classList?.contains('orb-core')) separateCores++;
      return inner.set.call(this, value);
    } });
    const cell = i => d.querySelector(`.cell[data-idx="${i}"]`);
    const point = i => ({ clientX: 40 + i % 6 * 60, clientY: 40 + Math.floor(i / 6) * 60, pointerType: 'touch' });
    d.elementFromPoint = () => cell(24);
    raidPointer(w, cell(24), 'pointerdown', 1, point(24));
    for (const i of [30, 31]) { d.elementFromPoint = () => cell(i); raidPointer(w, w, 'pointermove', 1, point(i)); }
    assert.deepEqual(Array.from(r.state.selected), [24, 30, 31]);
    const goldBefore = r.state.hero.gold;
    raidPointer(w, w, 'pointerup', 1, point(31));
    h.advance(419);
    assert.equal(r.state.hero.gold, goldBefore, 'settlement still waits for the 420ms chain surge');
    assert.equal(d.querySelectorAll('.orb-burst').length, 0);
    h.advance(1);
    assert.equal(r.state.hero.gold, goldBefore + 6);
    assert.equal(orbAt(b, 30), falling, 'the surviving node still falls into the actual vacancy');
    assert.equal(orbAt(b, 12), survivors[0]); assert.equal(orbAt(b, 7), survivors[1]);
    assert.equal(orbsBuilt, 3, 'only the three incoming orbs are built');
    assert.equal(separateCores, 0, 'incoming art is parsed with its orb, not in a second core update');
    for (const id of victims) assert.ok(d.querySelector(`.orb-burst[data-orb-id="${id}"]`));
    const fx = r.getBoardFxState().items;
    const bursts = Array.from(fx).filter(item => item.kind === 'burst').sort((a, z) => a.start - z.start);
    assert.equal(bursts.length, 3); assert.ok(fx.some(item => item.kind === 'detonate' && item.segs.length === 2));
    assert.deepEqual(bursts.map(item => item.start - bursts[0].start), [0, 58, 116]);
    assert.ok(bursts.every(item => item.dur === 300 && item.particles.length === (cores === 4 ? 7 : 10)));
    assert.equal(JSON.parse(w.localStorage.getItem(magitechKey('raid:activeRun'))).next.phase, 'enemy');

    const moving = [...d.querySelectorAll('#board .raid-orb[data-motion]')];
    assert.ok(moving.length >= 3);
    const styles = new Set(moving.map(node => node.style));
    const first = moving.map(node => [node.style.transform, node.style.opacity]);
    let writes = 0;
    for (const [name, original] of [['transform', transform], ['opacity', opacity]]) {
      Object.defineProperty(w.CSSStyleDeclaration.prototype, name, { ...original, set(value) {
        if (styles.has(this)) writes++;
        return original.set.call(this, value);
      } });
    }
    h.run(5, 16); // all falls are still before their per-column delays
    assert.deepEqual(moving.map(node => [node.style.transform, node.style.opacity]), first);
    assert.equal(writes, 0, 'no repeated inline-style writes on a waiting fall');
    // Preserve fill behavior if another animation changes the same properties.
    falling.style.transform = 'translate3d(99px,0,0)'; falling.style.opacity = '0.25';
    h.run(1, 16);
    assert.deepEqual([falling.style.transform, falling.style.opacity], first[moving.indexOf(falling)]);
    writes = 0;
    h.run(6, 16); // 176ms since the first frame; the first column waits 189ms
    assert.equal(writes, 0, 'unchanged waiting frames do not need restoring');
    assert.deepEqual(moving.map(node => [node.style.transform, node.style.opacity]), first);
    h.run(1, 16); // 192ms: the first fall starts, not sooner
    assert.equal(falling.style.transform, 'translate3d(0.00px,-119.73px,0)');
    assert.ok(writes > 0, 'falling starts at its normal time and speed');
    h.run(120, 16);
    assert.equal(r.state.turn, 1); assert.equal(r.state.resolving, false);
    assert.equal(d.querySelectorAll('.orb-burst,[data-motion]').length, 0);
    assert.equal(d.querySelectorAll('.cell > .raid-orb').length, 36);

    // Cancellation while entries are still waiting must clean them without
    // paying again or changing the already-saved action.
    r.newGame(2718); showOrbFixture(b, fill); w.dispatchEvent(new w.Event('resize'));
    for (const i of [24, 30, 31]) r.tryExtendChain(i);
    r.resolveChain(); h.advance(420);
    assert.ok(d.querySelectorAll('.orb-burst,[data-motion]').length > 0);
    const before = orbGameplay(b), saved = w.localStorage.getItem(magitechKey('raid:activeRun'));
    w.__orbTest.reduce(true);
    assert.equal(orbGameplay(b), before);
    assert.equal(w.localStorage.getItem(magitechKey('raid:activeRun')), saved);
    assert.equal(d.querySelectorAll('.orb-burst,[data-motion]').length, 0);
    h.run(5, 16); assert.equal(orbGameplay(b), before, 'stale callbacks do not restart a fall');
    h.advance(1800);
    assert.equal(r.state.turn, 1); assert.equal(r.state.resolving, false);
    assert.deepEqual(b.errors, []);
  } finally {
    Object.defineProperty(w.Element.prototype, 'innerHTML', inner);
    Object.defineProperty(w.CSSStyleDeclaration.prototype, 'transform', transform);
    Object.defineProperty(w.CSSStyleDeclaration.prototype, 'opacity', opacity);
    w.close();
  }
});

test('magitech transition #133: refill art and tile labels keep every variant in both languages', async () => {
  const b = await orbFixture({ setup(w) { treeArtFixture(w); } });
  try {
    const r = b.raid, d = b.dom.window.document;
    const phylactery = Object.assign(r.makeSkull(false, true, 32), { phylactery: true });
    const enemy = Object.assign(r.makeSkull(false, false, 0), { atk: 7, def: 8, hp: 9, maxHp: 9 });
    const cells = [
      { type: 'sword' }, { type: 'arrow' }, { type: 'shield' },
      { type: 'potion' }, { type: 'potion', acid: true }, { type: 'potion', mana: true },
      { type: 'potion', explosive: true }, { type: 'coin' }, { type: 'chain' }, { type: 'trophy' },
      { type: 'ornament', ornamentId: 'earth_owl' },
      { type: 'ornament', festiveGear: { kind: 'hat', classId: 'adventurer' } },
      { type: 'ornament', festiveGear: { kind: 'garland', classId: 'adventurer' } },
      { type: 'skull', skull: phylactery }, { type: 'skull', skull: enemy },
      { type: 'sword', magicSword: true, broken: true, frozen: true, burn: 4 },
    ];
    r.state.board = Array.from({ length: 36 }, (_, i) => cells[i] || { type: 'coin' });
    r.renderBoard();
    const icon = (i, selector) => assert.ok(orbAt(b, i).querySelector(`.orb-core ${selector}`), `tile ${i}: ${selector}`);
    for (const [i, selector] of [[0,'.weapon-texture'],[1,'.arrow-art'],[2,'.shield-texture'],
      [3,'.potion-art'],[4,'.potion-art'],[5,'.potion-art'],[6,'.potion-art'],[7,'.coin-3d svg'],
      [8,'svg'],[9,'.trophy-art'],[10,'.ornament-art'],[11,'.festive-gear-art'],
      [12,'.festive-gear-art'],[13,'.phylactery-art'],[14,'.skull-art']]) icon(i, selector);
    const enemyImage = orbAt(b, 14).querySelector('.skull-art');
    const label = i => d.querySelector(`.cell[data-idx="${i}"]`).getAttribute('aria-label');
    const expected = {
      ru: ['Стрела', 'Щит', 'Зелье', 'Кислотное зелье', 'Зелье маны', 'Зелье, взрывное', 'Монета', 'Цепь',
        'Трофей: рост или открытие меха без хода врагов', 'Ёлочная игрушка: тапни, чтобы забрать без хода врагов',
        'Шапочка для пилота Деда: тапни, чтобы забрать без хода врагов', 'Гирлянда для меха «Авантюрист»: тапни, чтобы забрать без хода врагов',
        'Филактерий Лича: включи в цепочку из 3+ монет в следующем ходу, иначе Лич воскреснет'],
      en: ['Arrow', 'Shield', 'Health potion', 'Acid potion', 'Mana potion', 'Health potion, explosive', 'Coin', 'Wildcard chain tile',
        'Trophy (tap to collect)', 'Tree ornament (tap to collect without enemy turn)',
        'Hat for pilot Old Man (tap to collect without enemy turn)', 'Garland for Adventurer (tap to collect without enemy turn)',
        'Lich Phylactery: include in a 3+ coin chain next turn or the Lich resurrects'],
    };
    for (const lang of ['ru', 'en']) {
      r.setLanguage(lang); r.renderBoard();
      assert.deepEqual(Array.from({ length: 13 }, (_, i) => label(i + 1)), expected[lang]);
      assert.match(label(0), lang === 'ru' ? /^Оружие: / : /^Weapon: /);
      assert.match(label(15), lang === 'ru' ? /сила 5 мечей.*сломано.*заморожено.*горит/ : /power of 5 swords.*broken.*frozen.*burning/);
      assert.match(label(14), /7.*8.*9/);
      assert.equal(orbAt(b, 14).querySelector('.skull-art'), enemyImage, 'translations do not replace a surviving enemy portrait');
      for (let i = 0; i < cells.length; i++) {
        const cell = d.querySelector(`.cell[data-idx="${i}"]`);
        assert.equal(cell.title, cell.getAttribute('aria-label'));
      }
    }
    const sword = orbAt(b, 0), image = sword.querySelector('.weapon-texture');
    const mace = Object.assign(r.makeItem('weapon'), { suffixIndex: 2, appearance: 37, name: 'Тяжёлая булава «Искра»' });
    assert.equal(r.equipItem(mace), true);
    r.setLanguage('ru'); r.renderBoard();
    assert.equal(label(0), 'Оружие: Тяжёлая булава «Искра»');
    assert.equal(orbAt(b, 0), sword); assert.equal(sword.querySelector('.weapon-texture'), image);
    assert.equal(image.dataset.weaponArt, 'techno-mace-v2');
    r.setLanguage('en'); r.renderBoard();
    assert.equal(label(0), 'Weapon: Heavy Mace "Spark"');
    // Unchanged coin tiles must not resolve a weapon name at all.
    r.state.board = Array.from({ length: 36 }, () => ({ type: 'coin' })); r.renderBoard();
    const equipment = r.state.equipment, find = equipment.find;
    let weaponLookups = 0;
    Object.defineProperty(equipment, 'find', { configurable: true, value(...args) { weaponLookups++; return find.apply(this, args); } });
    r.renderBoard();
    assert.equal(weaponLookups, 0, 'coin labels do not prepare unused weapon labels');
    delete equipment.find;
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

for (const host of ['Android APK', 'mobile WebView']) test(`magitech mobile motion: ${host} ignores legacy lite and startup spikes`, async () => {
  const b = await openMagitech({ start: false, setup(w) {
    if (host === 'Android APK') w.RaidAndroid = {};
    else w.Telegram = { WebApp: { platform: 'android' } };
    mobilePerfHarness(w, { legacy: true });
  } });
  try {
    const w = b.dom.window, root = w.document.documentElement, frames = w.__mobilePerf;
    assert.ok(root.classList.contains('mobile-webview'));
    assert.equal(root.classList.contains('android-app'), host === 'Android APK');
    assert.equal(root.dataset.raidPerf, undefined, 'the old, overly aggressive session flag is not reused');
    frames.run(10, 120); // Large load-time stalls, including the warmup boundary.
    assert.equal(root.dataset.raidPerf, undefined);
    frames.run(4, 45); // Four slow frames after warmup are not sustained load.
    frames.run(70, 16);
    assert.equal(root.dataset.raidPerf, undefined);
    assert.equal(w.sessionStorage.getItem('raid:perf:lite:v2'), null);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech mobile motion: weak hardware, cached lite and sustained frames still activate lite', async () => {
  for (const options of [{ cores: 4 }, { memory: 3 }, { renderer: 'Adreno (TM) 610' }, { cached: true }]) {
    const b = await openMagitech({ start: false, setup(w) { mobilePerfHarness(w, options); } });
    try {
      assert.equal(b.dom.window.document.documentElement.dataset.raidPerf, 'lite', JSON.stringify(options));
      assert.equal(b.dom.window.sessionStorage.getItem('raid:perf:lite:v2'), '1');
      assert.deepEqual(b.errors, []);
    } finally { b.dom.window.close(); }
  }
  for (const dt of [200, 800]) {
    const verySlow = await openMagitech({ start: false, setup(w) { mobilePerfHarness(w); } });
    try {
      const w = verySlow.dom.window;
      w.__mobilePerf.run(65, 16);
      w.__mobilePerf.run(8, dt);
      assert.equal(w.document.documentElement.dataset.raidPerf, 'lite', `${dt}ms sustained frames still downgrade before the probe ends`);
      assert.deepEqual(verySlow.errors, []);
    } finally { verySlow.dom.window.close(); }
  }
  const b = await openMagitech({ start: false, setup(w) { mobilePerfHarness(w); } });
  try {
    const w = b.dom.window, frames = w.__mobilePerf, root = w.document.documentElement;
    frames.run(20, 16);
    frames.visibility(true);
    frames.run(10, 900); // Background time must neither classify nor finish the probe.
    assert.equal(root.dataset.raidPerf, undefined);
    frames.visibility(false);
    frames.run(25, 40); // New warmup after foregrounding.
    assert.equal(root.dataset.raidPerf, undefined);
    frames.run(10, 40);
    assert.equal(root.dataset.raidPerf, undefined, 'ten slow frames are not enough to downgrade');
    frames.run(40, 40);
    assert.equal(root.dataset.raidPerf, 'lite', 'sustained slow mobile frames still enable the fallback');
    assert.equal(w.sessionStorage.getItem('raid:perf:lite:v2'), '1');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech mobile recovery: sustained startup slowdown retries, verifies full animation, and resizes a live canvas', async () => {
  const b = await mobileRecoveryFixture({ canvas: true });
  try {
    const w = b.dom.window, doc = w.document, root = doc.documentElement, h = w.__mobilePerf, raid = b.raid;
    const sword = doc.querySelector('#board .weapon-art'), before = orbGameplay(b);
    h.run(65, 16); h.run(40, 40);
    assert.equal(root.dataset.raidPerf, 'lite', 'the real startup detector switches to the fallback');
    assert.match(w.getComputedStyle(sword).animation, /^none/);
    assert.equal(w.sessionStorage.getItem('raid:perf:lite:v2'), '1');
    h.advance(31000);
    assert.equal(root.dataset.raidIdle, '1', 'the normal 12-second idle pause still applies');
    h.input();
    assert.equal(root.dataset.raidIdle, undefined);
    const rect = { left: 0, top: 0, width: 200, height: 200 };
    assert.equal(raid.pushCursorTrailPoint(20, 20, rect, { burst: true }), true);
    const fx = raid.getBoardFxState();
    assert.equal(fx.dpr, 1); assert.equal(fx.canvas.width, 200);
    h.run(180, 16);
    assert.equal(root.dataset.raidPerf, 'lite', 'a short period of good frames cannot restore immediately');
    raid.pushCursorTrailPoint(25, 20, rect, { burst: true });
    h.run(12, 16);
    assert.equal(root.dataset.raidPerf, undefined, 'a stable lite probe starts the normal-profile trial');
    assert.match(w.getComputedStyle(sword).animation, /weapon-idle-sway/);
    assert.equal(w.sessionStorage.getItem('raid:perf:lite:v2'), '1', 'the cached fallback stays until the full trial succeeds');
    assert.equal(fx.dpr, 1.5); assert.equal(fx.canvas.width, 300, 'the existing canvas upgrades immediately');
    assert.ok(fx.raf, 'the canvas is drawing when the profile changes');
    h.run(320, 16);
    assert.equal(root.dataset.raidPerf, undefined);
    assert.equal(w.sessionStorage.getItem('raid:perf:lite:v2'), null, 'only a stable normal profile clears the cached fallback');
    assert.ok(h.transforms.length && h.transforms.every(args => args[0] > 0 && args[3] > 0));
    assert.equal(orbGameplay(b), before, 'performance recovery changes presentation, not game state');
    h.advance(4100);
    assert.equal(root.dataset.raidIdle, '1');
    assert.equal(w.getComputedStyle(sword).animationPlayState, 'paused');
    h.input();
    assert.equal(root.dataset.raidIdle, undefined);
    assert.notEqual(w.getComputedStyle(sword).animationPlayState, 'paused');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

for (const host of ['Android APK', 'mobile WebView']) test(`magitech mobile recovery: ${host} rechecks an existing v2 session flag on the battle board`, async () => {
  const b = await mobileRecoveryFixture({ host, cached: true });
  try {
    const w = b.dom.window, h = w.__mobilePerf, root = w.document.documentElement;
    assert.equal(root.dataset.raidPerf, 'lite');
    h.advance(31000); h.input();
    h.run(192, 16);
    assert.equal(root.dataset.raidPerf, undefined);
    assert.equal(w.sessionStorage.getItem('raid:perf:lite:v2'), '1', 'an interrupted trial will start safely in lite');
    h.run(320, 16);
    assert.equal(w.sessionStorage.getItem('raid:perf:lite:v2'), null);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech mobile recovery: cached flag does not mask weak CPU, memory or GPU', async () => {
  for (const options of [{ cores: 4, cached: true }, { memory: 3, cached: true }, { renderer: 'Adreno (TM) 610', cached: true }, { renderer: 'Mali-T760', cached: true }]) {
    const b = await mobileRecoveryFixture(options);
    try {
      const w = b.dom.window, h = w.__mobilePerf, root = w.document.documentElement;
      h.advance(31000); h.input(); h.run(700, 16);
      assert.equal(root.dataset.raidPerf, 'lite', `known weak hardware keeps its protective profile: ${JSON.stringify(options)}`);
      assert.equal(w.sessionStorage.getItem('raid:perf:lite:v2'), '1');
      assert.match(w.getComputedStyle(w.document.querySelector('#board .weapon-art')).animation, /^none/);
      assert.deepEqual(b.errors, []);
    } finally { b.dom.window.close(); }
  }
});

test('magitech mobile recovery: the Garage alone cannot prove the battle load is fast', async () => {
  const b = await openMagitech({ start: false, setup(w) { w.RaidAndroid = {}; mobilePerfHarness(w, { cached: true, clock: true }); } });
  try {
    const w = b.dom.window, h = w.__mobilePerf, root = w.document.documentElement;
    h.advance(31000); h.input(); h.run(300, 16);
    assert.equal(root.dataset.raidPerf, 'lite', 'no trial against an empty board under the Garage');
    w.document.querySelector('.picker-card-btn:not(.locked)').click(); b.raid.newGame(2718);
    w.document.querySelector('#guide-close')?.click(); w.dispatchEvent(new w.Event('resize'));
    h.input(); h.run(192, 16);
    assert.equal(root.dataset.raidPerf, undefined, 'normal trial begins after the real board becomes active');
    h.run(320, 16);
    assert.equal(w.sessionStorage.getItem('raid:perf:lite:v2'), null);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech mobile recovery: slow frames and a failed trial back off instead of flapping', async () => {
  const b = await mobileRecoveryFixture({ cached: true, canvas: true });
  try {
    const w = b.dom.window, h = w.__mobilePerf, root = w.document.documentElement, raid = b.raid;
    h.advance(31000); h.input();
    // Most frames by count are fast, but most time is spent in a few stalls.
    h.run(70, 16); h.run(3, 800);
    assert.equal(root.dataset.raidPerf, 'lite', 'a low slow-frame count alone cannot hide long stalls');
    h.advance(31000); h.input(); h.run(200, 16);
    assert.equal(root.dataset.raidPerf, 'lite', 'the first failed check waits 60 seconds, not 30');
    h.advance(31000); h.input();
    const rect = { left: 0, top: 0, width: 200, height: 200 };
    raid.pushCursorTrailPoint(20, 20, rect, { burst: true }); h.run(192, 16);
    const fx = raid.getBoardFxState();
    assert.equal(root.dataset.raidPerf, undefined); assert.equal(fx.dpr, 1.5);
    assert.equal(fx.raf, 0, 'trial monitor is tested without an active Canvas loop');
    h.run(13, 40);
    assert.equal(root.dataset.raidPerf, 'lite', 'sustained jank during the full trial restores lite');
    assert.equal(w.sessionStorage.getItem('raid:perf:lite:v2'), '1');
    assert.equal(fx.dpr, 1); assert.equal(fx.canvas.width, 200, 'rollback resizes the existing canvas');
    h.advance(61000); h.input(); h.run(200, 16);
    assert.equal(root.dataset.raidPerf, 'lite', 'a failed trial now waits 120 seconds');
    h.advance(61000); h.input(); h.run(192, 16);
    assert.equal(root.dataset.raidPerf, undefined);
    h.run(320, 16);
    assert.equal(w.sessionStorage.getItem('raid:perf:lite:v2'), null);
    assert.ok(h.transforms.every(args => args[0] > 0 && args[3] > 0));
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech mobile recovery: repeated failures cap their retry delay at five minutes', async () => {
  const b = await mobileRecoveryFixture({ cached: true });
  try {
    const w = b.dom.window, h = w.__mobilePerf, root = w.document.documentElement;
    h.advance(31000); h.input();
    for (const wait of [61000, 121000, 241000, 301000]) {
      h.run(80, 40); // A full slow lite window doubles the next wait.
      assert.equal(root.dataset.raidPerf, 'lite');
      h.advance(wait); h.input();
    }
    h.run(80, 40); // Failure after reaching the five-minute cap.
    h.advance(250000); h.input(); h.run(200, 16);
    assert.equal(root.dataset.raidPerf, 'lite', 'the retry does not fire before the capped delay');
    h.advance(51000); h.input(); h.run(192, 16); h.run(320, 16);
    assert.equal(root.dataset.raidPerf, undefined, 'the next retry is not pushed beyond five minutes');
    assert.equal(w.sessionStorage.getItem('raid:perf:lite:v2'), null);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech mobile recovery: tile drops do not count as ordinary animated board time', async () => {
  const b = await mobileRecoveryFixture({ cached: true });
  try {
    const w = b.dom.window, h = w.__mobilePerf, root = w.document.documentElement;
    const board = w.document.querySelector('#board'), sword = board.querySelector('.weapon-art');
    h.advance(31000); h.input();
    board.classList.add('board-animating');
    assert.equal(w.getComputedStyle(sword).animationPlayState, 'paused');
    h.run(400, 16);
    assert.equal(root.dataset.raidPerf, 'lite', 'paused decorative loops do not prove the lite profile is stable');
    board.classList.remove('board-animating'); h.run(192, 16);
    assert.equal(root.dataset.raidPerf, undefined);
    h.input(); board.classList.add('board-animating'); h.run(200, 16);
    assert.equal(w.sessionStorage.getItem('raid:perf:lite:v2'), '1', 'paused loops cannot complete the full-profile trial');
    board.classList.remove('board-animating'); h.run(320, 16);
    assert.equal(w.sessionStorage.getItem('raid:perf:lite:v2'), null);
    assert.notEqual(w.getComputedStyle(sword).animationPlayState, 'paused');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech mobile recovery: a long frame gap cannot certify an interrupted trial', async () => {
  const b = await mobileRecoveryFixture({ cached: true });
  try {
    const w = b.dom.window, h = w.__mobilePerf, root = w.document.documentElement;
    h.advance(31000); h.input(); h.run(192, 16);
    assert.equal(root.dataset.raidPerf, undefined);
    h.run(1, 950);
    assert.equal(root.dataset.raidPerf, 'lite');
    assert.equal(w.sessionStorage.getItem('raid:perf:lite:v2'), '1');
    h.advance(31000); h.input(); h.run(192, 16); h.run(320, 16);
    assert.equal(root.dataset.raidPerf, undefined);
    assert.equal(w.sessionStorage.getItem('raid:perf:lite:v2'), null);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech mobile recovery: visibility, Android resume and idle invalidate an unfinished trial', async () => {
  const b = await mobileRecoveryFixture({ cached: true });
  try {
    const w = b.dom.window, h = w.__mobilePerf, root = w.document.documentElement;
    const sword = w.document.querySelector('#board .weapon-art');
    h.advance(31000); h.input(); h.run(192, 16);
    assert.equal(root.dataset.raidPerf, undefined);
    h.visibility(true);
    assert.equal(root.dataset.raidPerf, 'lite', 'backgrounding rolls back an unproven trial immediately');
    assert.equal(root.dataset.raidIdle, '1');
    h.advance(120000); h.run(100, 16);
    assert.equal(root.dataset.raidPerf, 'lite');
    h.visibility(false);
    assert.equal(root.dataset.raidIdle, undefined);
    h.run(90, 16);
    assert.equal(root.dataset.raidPerf, 'lite', 'partial samples from before the background are discarded');
    h.visibility(true); h.visibility(false); h.run(192, 16);
    assert.equal(root.dataset.raidPerf, undefined);
    assert.equal(typeof w.__RAID_ANDROID_APP_RESUMED__, 'function');
    w.__RAID_ANDROID_APP_RESUMED__(); // Native WebView resume, without visibilitychange.
    assert.equal(root.dataset.raidPerf, 'lite', 'resume without a visibility event also invalidates the trial');
    h.run(192, 16);
    assert.equal(root.dataset.raidPerf, undefined);
    h.advance(12000);
    assert.equal(root.dataset.raidIdle, '1');
    assert.equal(root.dataset.raidPerf, 'lite', 'idle cannot leave a trial running');
    assert.match(w.getComputedStyle(sword).animation, /^none/);
    h.input(); h.run(192, 16); h.run(320, 16);
    assert.equal(root.dataset.raidPerf, undefined);
    assert.equal(w.sessionStorage.getItem('raid:perf:lite:v2'), null);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech mobile recovery: manual and OS reduced motion cancel trials and always win', async () => {
  const b = await mobileRecoveryFixture({ cached: true });
  try {
    const w = b.dom.window, h = w.__mobilePerf, root = w.document.documentElement;
    const sword = w.document.querySelector('#board .weapon-art');
    h.advance(31000); h.input(); h.run(192, 16);
    assert.equal(root.dataset.raidPerf, undefined);
    visualToggle(b, 'animations', false);
    assert.equal(root.dataset.raidMotion, 'off');
    assert.equal(root.dataset.raidPerf, 'lite', 'turning motion off aborts the trial');
    assert.match(w.getComputedStyle(sword).animation, /^none/);
    h.advance(40000); h.input(); h.run(300, 16);
    assert.equal(root.dataset.raidPerf, 'lite');
    assert.equal(w.sessionStorage.getItem('raid:perf:lite:v2'), '1');
    visualToggle(b, 'animations', true); h.input(); h.run(192, 16);
    assert.equal(root.dataset.raidPerf, undefined);
    w.__orbTest.reduce(true);
    assert.equal(root.dataset.raidMotion, 'off');
    assert.equal(root.dataset.raidPerf, 'lite', 'OS reduced motion also aborts the trial');
    assert.equal(w.document.querySelector('#menu-visual [data-raid-visual="animations"]').checked, true);
    h.advance(40000); h.input(); h.run(300, 16);
    assert.equal(root.dataset.raidPerf, 'lite');
    w.__orbTest.reduce(false); h.input(); h.run(192, 16); h.run(320, 16);
    assert.equal(root.dataset.raidPerf, undefined); assert.equal(root.dataset.raidMotion, 'on');
    assert.match(w.getComputedStyle(sword).animation, /weapon-idle-sway/);
    visualToggle(b, 'animations', false);
    assert.equal(root.dataset.raidMotion, 'off'); assert.match(w.getComputedStyle(sword).animation, /^none/);
    visualToggle(b, 'animations', true);
    assert.equal(root.dataset.raidMotion, 'on'); assert.match(w.getComputedStyle(sword).animation, /weapon-idle-sway/);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech mobile recovery: FX downgrade can recover, and a quick relapse waits longer', async () => {
  const b = await mobileRecoveryFixture({ canvas: true });
  try {
    const w = b.dom.window, h = w.__mobilePerf, root = w.document.documentElement, raid = b.raid;
    h.run(140, 16); // Finish the initial mobile probe normally.
    const rect = { left: 0, top: 0, width: 200, height: 200 };
    for (let i = 0; i < 16 && !root.dataset.raidPerf; i++) {
      if (i % 4 === 0) raid.pushCursorTrailPoint(20 + i, 20, rect, { burst: true });
      h.run(1, 40);
    }
    assert.equal(root.dataset.raidPerf, 'lite', 'the active FX path caused the downgrade');
    h.advance(31000); h.input(); h.run(192, 16); h.run(320, 16);
    assert.equal(root.dataset.raidPerf, undefined);
    assert.equal(w.sessionStorage.getItem('raid:perf:lite:v2'), null);
    for (let i = 0; i < 16 && !root.dataset.raidPerf; i++) {
      if (i % 4 === 0) raid.pushCursorTrailPoint(30 + i, 20, rect, { burst: true });
      h.run(1, 40);
    }
    assert.equal(root.dataset.raidPerf, 'lite', 'a new slow effect still protects the device');
    h.advance(31000); h.input(); h.run(200, 16);
    assert.equal(root.dataset.raidPerf, 'lite', 'an immediate relapse doubles the cool-down');
    h.advance(31000); h.input(); h.run(192, 16); h.run(320, 16);
    assert.equal(root.dataset.raidPerf, undefined);
    assert.equal(w.sessionStorage.getItem('raid:perf:lite:v2'), null);
    h.advance(121000); h.input(); // A healthy profile for two minutes resets the backoff.
    for (let i = 0; i < 16 && !root.dataset.raidPerf; i++) {
      if (i % 4 === 0) raid.pushCursorTrailPoint(40 + i, 20, rect, { burst: true });
      h.run(1, 40);
    }
    assert.equal(root.dataset.raidPerf, 'lite');
    h.advance(31000); h.input(); h.run(192, 16);
    assert.equal(root.dataset.raidPerf, undefined, 'after a long healthy period the initial 30-second wait is restored');
    h.run(320, 16);
    assert.equal(w.sessionStorage.getItem('raid:perf:lite:v2'), null);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech mobile motion: separate FX spikes do not accumulate, sustained FX downgrades without a zero canvas transform', async () => {
  const b = await openMagitech({ start: false, setup(w) { mobilePerfHarness(w, { canvas: true }); } });
  try {
    const w = b.dom.window, h = w.__mobilePerf, raid = b.raid;
    h.run(140, 16); // Complete the initial probe at a stable rate.
    const rect = { left: 0, top: 0, width: 200, height: 200 };
    for (let burst = 0; burst < 2; burst++) {
      assert.equal(raid.pushCursorTrailPoint(20, 20, rect, { burst: true }), true);
      h.run(8, 40);
      assert.equal(w.document.documentElement.dataset.raidPerf, undefined);
      h.run(1, 850); // Let the trail fully end before the next gesture.
      assert.equal(raid.getBoardFxState().raf, 0);
    }
    for (let i = 0; i < 15 && !w.document.documentElement.dataset.raidPerf; i++) {
      if (i % 4 === 0) raid.pushCursorTrailPoint(20 + i, 20, rect, { burst: true });
      h.run(1, 40);
    }
    const fx = raid.getBoardFxState();
    assert.equal(w.document.documentElement.dataset.raidPerf, 'lite');
    assert.equal(fx.dpr, 1, 'the current canvas is resized as soon as lite activates');
    assert.equal(fx.canvas.width, 200);
    assert.ok(h.transforms.length);
    assert.ok(h.transforms.every(args => args[0] !== 0 && args[3] !== 0), 'no effect frame is rendered with a zero-scale canvas');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech mobile motion: the startup probe can downgrade a live FX canvas without a zero transform', async () => {
  const b = await openMagitech({ start: false, setup(w) { mobilePerfHarness(w, { canvas: true }); } });
  try {
    const w = b.dom.window, h = w.__mobilePerf, raid = b.raid;
    h.run(65, 16); // The probe has just finished warming up, but is still sampling.
    const rect = { left: 0, top: 0, width: 200, height: 200 };
    let steps = 0;
    while (steps < 11 && !w.document.documentElement.dataset.raidPerf) {
      assert.equal(raid.pushCursorTrailPoint(20 + steps, 20, rect, { burst: true }), true);
      h.run(1, 200);
      steps++;
    }
    const fx = raid.getBoardFxState();
    assert.equal(w.document.documentElement.dataset.raidPerf, 'lite');
    assert.ok(steps < 12, 'the initial probe, not the 12-frame FX counter, caused the downgrade');
    assert.equal(fx.dpr, 1);
    assert.equal(fx.canvas.width, 200);
    assert.ok(h.transforms.length);
    assert.ok(h.transforms.every(args => args[0] !== 0 && args[3] !== 0));
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech mobile performance #48: externalized cache-busted assets, zero backdrop-filter/preserve-3d, GPU weapon glint, and automatic low-end perf mode', async () => {
  const fs = require('node:fs'), path = require('node:path');
  const html = fs.readFileSync(path.join(root, 'lunapark-raid-magitech.html'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'miniapp_preview/raid_magitech.css'), 'utf8');
  assert.ok(Buffer.byteLength(html, 'utf8') < 2.5 * 1024 * 1024, 'bundle stays under 2.5 MiB');
  assert.doesNotMatch(html, /data:audio\/mpeg;base64,/);
  assert.doesNotMatch(html, /data:image\/webp;base64,UklGR/, 'all WebP sprites and masks are externalized');
  assert.doesNotMatch(css, /backdrop-filter:/);
  assert.doesNotMatch(css, /\.coin-reverse|\.coin-edge-belt/, '2-layer 3D coin sway replaces the old 4-layer full rotation');
  const lite = await openMagitech({ setup(w) { Object.defineProperty(w.navigator, 'hardwareConcurrency', { value: 4, configurable: true }); } });
  try {
    const doc = lite.dom.window.document;
    assert.equal(doc.documentElement.dataset.raidPerf, 'lite', '4-core phone automatically enables lite mode without a UI toggle');
    assert.equal(doc.querySelector('#raid-intro-music').getAttribute('preload'), 'none');
    assert.equal(doc.querySelector('#raid-sword-taken').getAttribute('preload'), 'metadata');
    assert.match(doc.querySelector('#raid-intro-music').getAttribute('src'), /^miniapp_preview\/intro_music\.mp3\?v=[a-f0-9]{12}$/);
    const portraits = lite.dom.window.RAID_MONSTER_ART;
    const keys = Object.keys(portraits);
    assert.equal(keys.length, 140, 'all 140 monster portraits mapped');
    for (const key of keys) {
      assert.match(portraits[key], new RegExp(`^miniapp_preview/assets/monsters/${key}\\.webp\\?v=[a-f0-9]{12}$`));
      assert.ok(fs.existsSync(path.join(root, 'miniapp_preview/assets/monsters', `${key}.webp`)), `external monster file exists: ${key}.webp`);
    }
    assert.deepEqual(lite.errors, []);
  } finally { lite.dom.window.close(); }
  const fast = await openMagitech({ setup(w) { Object.defineProperty(w.navigator, 'hardwareConcurrency', { value: 8, configurable: true }); Object.defineProperty(w.navigator, 'deviceMemory', { value: 8, configurable: true }); } });
  try {
    const doc = fast.dom.window.document;
    assert.equal(doc.documentElement.dataset.raidPerf, undefined, '8-core/8GB device stays in full visual mode');
    assert.doesNotMatch(css, /\.weapon-glint\s*\{[^}]*mix-blend-mode/, 'weapon glint avoids costly per-tile blend passes');
    assert.match(css, /html\[data-raid-idle="1"\][^]*animation-play-state:\s*paused/, 'idle anti-overheating pauses looping animations');
    // Verify unique SVG clipPath IDs when multiple potions fall across turns.
    showOrbFixture(fast, () => ({ type: 'potion' }));
    [0, 1, 2].forEach(i => fast.raid.tryExtendChain(i));
    fast.raid.resolveChain();
    const seenIds = new Set();
    for (const el of doc.querySelectorAll('#board [id]')) {
      assert.equal(seenIds.has(el.id), false, `duplicate SVG/DOM id in board: ${el.id}`);
      seenIds.add(el.id);
    }
    assert.deepEqual(fast.errors, []);
  } finally { fast.dom.window.close(); }
});

test('magitech onboarding #51: locked mech explains trophy unlock, animated guide auto-opens once for new players, and combat hints sword+enemy chains', async () => {
  const b = await openMagitech({ start: false });
  try {
    const doc = b.dom.window.document;
    // 1. Locked mech (Barbarian) keeps the full circular garage intact and replaces disabled Launch with a clickable "🔒 Как открыть?" button.
    const barbBtn = doc.querySelector('.picker-card-btn[data-class-id="barbarian"]');
    assert.ok(barbBtn && barbBtn.classList.contains('locked'));
    assert.match(barbBtn.textContent, /ТРОФЕЙ/);
    barbBtn.click();
    const detailBody = doc.querySelector('.mech-detail-body.mech-garage-home');
    assert.ok(detailBody && !detailBody.classList.contains('is-locked'));
    assert.ok(detailBody.querySelector('.mech-garage-hero img'), 'mech portrait stays untouched');
    assert.ok(detailBody.querySelector('.mech-cockpit-art'), 'cockpit stays untouched');
    const unlockBtn = detailBody.querySelector('.mech-unlock-button');
    assert.ok(unlockBtn, 'locked mech shows clickable "Как открыть?" button in place of disabled Launch');
    assert.match(unlockBtn.textContent, /Как открыть/);

    // Tapping "🔒 Как открыть?" opens the clean unlock info view inside .mech-info-view.
    unlockBtn.click();
    const infoBody = doc.querySelector('.mech-detail-body.mech-info-view');
    assert.ok(infoBody, 'clicking unlock button opens scrollable info view');
    assert.match(infoBody.textContent, /Как открыть «Варвар»/);
    assert.match(infoBody.textContent, /особых врагов и боссов/i);
    assert.match(infoBody.textContent, /Открыто:\s*1\s*\/\s*10/);
    assert.match(infoBody.textContent, /До трофея:\s*1\s*особ/);
    assert.ok(infoBody.querySelector('img.mech-unlock-view-trophy')?.getAttribute('src')?.includes('raid_trophy'));

    // Switching difficulty to Easy warns that trophies do not drop on Easy.
    const diffSelect = doc.querySelector('#difficulty-select');
    if (diffSelect) {
      diffSelect.value = '0';
      doc.querySelector('.mech-detail-back').click();
      doc.querySelector('.mech-unlock-button').click();
      assert.match(doc.querySelector('.mech-unlock-view-meta').textContent, /Лёгкий/);
      diffSelect.value = '1';
    }

    // "Показать в гайде →" opens animated beginner guide directly at scene 2 (trophy/mechs).
    doc.querySelector('.mech-unlock-guide-btn').click();
    const guide = doc.querySelector('#beginner-guide');
    assert.ok(guide.classList.contains('show'));
    assert.equal(doc.querySelector('#guide-player').dataset.scene, '2');
    assert.equal(doc.querySelectorAll('#guide-tiles .guide-tile').length, 9);
    assert.match(doc.querySelector('#guide-caption').textContent, /Варвара/);
    // Tab switching & navigation arrows work smoothly.
    doc.querySelector('#guide-prev').click();
    assert.equal(doc.querySelector('#guide-player').dataset.scene, '1');
    doc.querySelector('.guide-tab[data-guide-scene="0"]').click();
    assert.equal(doc.querySelector('#guide-player').dataset.scene, '0');
    assert.match(doc.querySelector('#guide-caption').textContent, /мечами в одну цепь/i);
    // Closing sets raid:guideSeen = '1'.
    doc.querySelector('#guide-close').click();
    assert.equal(guide.classList.contains('show'), false);
    assert.equal(b.dom.window.localStorage.getItem(magitechKey('raid:guideSeen')), '1');

    // 2. First-run auto-show: clear guideSeen on a fresh profile and launch first run via UI.
    b.dom.window.localStorage.removeItem(magitechKey('raid:guideSeen'));
    launchMagitechMech(doc, 'adventurer');
    assert.ok(guide.classList.contains('show'), 'animated guide auto-opens before first battle for new players');
    assert.equal(doc.querySelector('#guide-player').dataset.scene, '0');
    doc.querySelector('#guide-close').click();
    assert.equal(guide.classList.contains('show'), false);
    assert.equal(b.dom.window.localStorage.getItem(magitechKey('raid:guideSeen')), '1');

    // Second run must NOT auto-open the guide again.
    doc.querySelector('#menu-btn').click();
    doc.querySelector('#menu-restart').click();
    doc.querySelector('#restart-confirm').click();
    assert.equal(guide.classList.contains('show'), false, 'guide does not auto-open after already seen');

    // 3. In-combat contextual hint when chaining enemies without swords.
    const mkEnemy = () => ({ type: 'skull', skull: Object.assign(b.raid.makeSkull(false, false, 0), { hp: 20, maxHp: 20, atk: 2, def: 1, enteredTurn: -1 }) });
    b.raid.state.board[0] = mkEnemy();
    b.raid.state.board[1] = mkEnemy();
    b.raid.state.board[2] = mkEnemy();
    b.raid.tryExtendChain(0);
    b.raid.tryExtendChain(1);
    assert.ok(doc.querySelector('#chain-tip').classList.contains('show'));
    assert.match(doc.querySelector('#chain-tip').textContent, /Веди к мечу/i);
    // Releasing 2 enemies flashes a friendly sword+enemy hint.
    b.raid.resolveChain();
    assert.match(doc.querySelector('#notice')?.textContent || doc.body.textContent, /одной цепи с мечами/i);
    // Chaining 3 enemies without swords and 0 kills adds an inline hint in #chain-tip.
    b.raid.tryExtendChain(0);
    b.raid.tryExtendChain(1);
    b.raid.tryExtendChain(2);
    assert.match(doc.querySelector('#chain-tip').textContent, /Добавь меч в цепь/i);
    b.raid.clearChain();

    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech polish #52: clean launch button, crystal potion shimmer, compact toggle/tile menu, and outside-tap dismissal across all popups', async () => {
  const b = await openMagitech({ start: false, seed: 2052, dismissUpdates: false });
  try {
    const win = b.dom.window, doc = win.document;

    // 1. Clean shaped launch/unlock button CSS has no rectangular box-shadow/outline.
    const cssText = [...doc.querySelectorAll('style')].map(s => s.textContent).join('\n');
    assert.match(cssText, /\.mech-detail-body\.mech-garage-home\s*>\s*\.mech-go-button,[\s\S]*box-shadow:\s*none[\s\S]*outline:\s*none/);
    assert.match(cssText, /filter:\s*drop-shadow\(/);

    // 4a. #updates-modal closes on outside tap (own pointerdown + click on backdrop).
    const updatesModal = doc.querySelector('#updates-modal');
    assert.ok(updatesModal.classList.contains('show'), 'updates modal opens on first visit');
    updatesModal.dispatchEvent(new win.Event('pointerdown', { bubbles: true }));
    updatesModal.dispatchEvent(new win.MouseEvent('click', { bubbles: true, detail: 1 }));
    assert.equal(updatesModal.classList.contains('show'), false, 'outside tap closes #updates-modal');

    // 4b. #picker-visual (<details>) closes on outside pointerdown and Escape from inside its panel.
    const pickerVisual = doc.querySelector('#picker-visual');
    const pickerVisualPanel = doc.querySelector('#picker-visual-panel');
    assert.equal(pickerVisualPanel.parentElement, pickerVisual, 'settings panel stays inside <details id="picker-visual"> for native disclosure & focus/Escape handling');
    pickerVisual.open = true;
    pickerVisualPanel.dispatchEvent(new win.Event('pointerdown', { bubbles: true }));
    assert.equal(pickerVisual.open, true, 'pointerdown inside the settings panel keeps settings open');
    pickerVisualPanel.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(pickerVisual.open, false, 'Escape inside #picker-visual-panel closes #picker-visual');
    pickerVisual.open = true;
    doc.querySelector('#picker-title').dispatchEvent(new win.Event('pointerdown', { bubbles: true }));
    assert.equal(pickerVisual.open, false, 'outside pointerdown closes #picker-visual');

    // 4c. #history-modal closes on outside click.
    doc.querySelector('#picker-history').click();
    const historyModal = doc.querySelector('#history-modal');
    assert.ok(historyModal.classList.contains('show'));
    historyModal.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
    assert.equal(historyModal.classList.contains('show'), false, 'outside tap closes #history-modal');

    // Start a run via garage (mark guide seen first so run opens directly).
    win.localStorage.setItem(magitechKey('raid:guideSeen'), '1');
    launchMagitechMech(doc, 'adventurer');
    assert.ok(b.raid.state, 'run started');

    // 2. Potions on board render clean crystal sprite + glass sheen + sparkles without wrapper bands.
    b.raid.state.board[0] = { type: 'potion' };
    b.raid.state.board[1] = { type: 'potion', mana: true };
    b.raid.state.board[2] = { type: 'potion', acid: true };
    b.raid.state.board[3] = { type: 'potion', explosive: true };
    assert.equal(b.raid.saveRun(), true);
    assert.equal(b.raid.resumeSavedRun(), true);
    for (let i = 0; i < 4; i++) {
      const cellEl = doc.querySelector(`#board .cell[data-idx="${i}"]`);
      assert.ok(cellEl.querySelector('.potion-art'), `potion ${i} renders full crystal sprite`);
      assert.ok(cellEl.querySelector('.potion-glass-sheen'), `potion ${i} has glass sheen`);
      if (i < 3) assert.ok(cellEl.querySelectorAll('.potion-sparkle').length >= 2, `potion ${i} has crystal sparkles`);
      assert.equal(cellEl.querySelector('.potion-wave'), null, `potion ${i} has no protruding wrapper wave`);
      assert.equal(cellEl.querySelector('clipPath'), null, `potion ${i} has no clipped band`);
    }

    // 3. Redesigned pause menu: inline switches + 6 icon tiles + sound/music sync.
    const menuModal = doc.querySelector('#menu-modal');
    doc.querySelector('#menu-btn').click();
    assert.ok(menuModal.classList.contains('show'));
    assert.equal(menuModal.querySelectorAll('.menu-grid .menu-tile:not([hidden])').length, 6, 'menu has 6 visible icon tiles');
    assert.ok(menuModal.querySelector('#menu-visual input[data-raid-visual="shells"]'));
    assert.ok(menuModal.querySelector('#menu-visual input[data-raid-visual="animations"]'));
    assert.ok(menuModal.querySelector('#menu-sound-on'));
    assert.ok(menuModal.querySelector('#menu-music-on'));
    assert.equal(menuModal.querySelectorAll('input[name="haptics-menu"]').length, 3);

    // Sound toggle inside pause menu stays in sync with #sound-on.
    const soundMain = doc.querySelector('#sound-on');
    const soundMenu = doc.querySelector('#menu-sound-on');
    soundMenu.checked = !soundMain.checked;
    soundMenu.dispatchEvent(new win.Event('change', { bubbles: true }));
    assert.equal(soundMain.checked, soundMenu.checked, '#menu-sound-on syncs to #sound-on');

    // Music toggle inside pause menu stays in sync with #music-on.
    const musicMain = doc.querySelector('#music-on');
    const musicMenu = doc.querySelector('#menu-music-on');
    musicMenu.checked = !musicMain.checked;
    musicMenu.dispatchEvent(new win.Event('change', { bubbles: true }));
    assert.equal(musicMain.checked, musicMenu.checked, '#menu-music-on syncs to #music-on');

    // 4d. Outside tap closes #menu-modal; #menu-x-close also closes it.
    menuModal.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
    assert.equal(menuModal.classList.contains('show'), false, 'outside tap closes #menu-modal');
    doc.querySelector('#menu-btn').click();
    doc.querySelector('#menu-x-close').click();
    assert.equal(menuModal.classList.contains('show'), false, '#menu-x-close closes #menu-modal');

    // 4e. Outside tap closes #restart-modal.
    doc.querySelector('#menu-btn').click();
    doc.querySelector('#menu-restart').click();
    const restartModal = doc.querySelector('#restart-modal');
    assert.ok(restartModal.classList.contains('show'));
    restartModal.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
    assert.equal(restartModal.classList.contains('show'), false, 'outside tap closes #restart-modal');

    // 4f. Outside tap closes #beginner-guide.
    doc.querySelector('#menu-btn').click();
    doc.querySelector('#menu-help').click();
    const guide = doc.querySelector('#beginner-guide');
    assert.ok(guide.classList.contains('show'));
    guide.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
    assert.equal(guide.classList.contains('show'), false, 'outside tap closes #beginner-guide');

    // 4g. Outside tap closes #help-modal.
    const helpModal = doc.querySelector('#help-modal');
    helpModal.classList.add('show');
    helpModal.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
    assert.equal(helpModal.classList.contains('show'), false, 'outside tap closes #help-modal');

    // 4h. Outside tap closes non-mandatory #modal ('stats'), but NEVER closes mandatory reward ('level').
    doc.querySelector('#stats-btn').click();
    const combatModal = doc.querySelector('#modal');
    assert.ok(combatModal.classList.contains('show'));
    assert.equal(b.raid.state.pendingModal, 'stats');
    combatModal.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
    assert.equal(combatModal.classList.contains('show'), false, 'outside tap closes stats #modal');
    assert.equal(b.raid.state.pendingModal, null);

    b.raid.state.hero.xp = 100;
    b.raid.checkLevelUp();
    assert.ok(combatModal.classList.contains('show'));
    assert.equal(b.raid.state.pendingModal, 'level');
    combatModal.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
    assert.ok(combatModal.classList.contains('show'), 'outside tap must NOT dismiss mandatory level modal');
    assert.equal(b.raid.state.pendingModal, 'level');

    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech modes: Classic, Sprint (100 turns) and Pretzel (diagonal X crossings) with friendly guide and live chain-tip counter', async () => {
  const b = await openMagitech({ start: false, seed: 3052 });
  try {
    const win = b.dom.window, doc = win.document;
    win.localStorage.setItem(magitechKey('raid:guideSeen'), '1');

    // Open region & mode selection screen from Adventurer garage.
    doc.querySelector('.picker-card-btn[data-class-id="adventurer"]').click();
    doc.querySelector('.mech-go-button').click();
    assert.equal(doc.querySelector('#raid-region-screen').hidden, false);

    // 3 mode pills + live description update + Pretzel locks difficulty note.
    const classicPill = doc.querySelector('.mode-pill[data-raid-mode="classic"]');
    const sprintPill = doc.querySelector('.mode-pill[data-raid-mode="sprint"]');
    const pretzelPill = doc.querySelector('.mode-pill[data-raid-mode="pretzel"]');
    const desc = doc.querySelector('#region-mode-desc');
    assert.equal(classicPill.getAttribute('aria-pressed'), 'true');
    assert.match(desc.textContent, /бесконечный рейд/i);

    sprintPill.click();
    assert.equal(sprintPill.getAttribute('aria-pressed'), 'true');
    assert.equal(doc.querySelector('#mode-select').value, 'sprint');
    assert.match(desc.textContent, /100 ходов/i);
    assert.equal(doc.querySelector('#difficulty-lock-note').hidden, true);

    pretzelPill.click();
    assert.equal(pretzelPill.getAttribute('aria-pressed'), 'true');
    assert.equal(doc.querySelector('#mode-select').value, 'pretzel');
    assert.match(desc.textContent, /крест-накрест/i);
    assert.equal(doc.querySelector('#difficulty-lock-note').hidden, false);

    // Friendly modes guide modal opens with Pretzel X-crossing SVG diagram and closes on outside tap.
    doc.querySelector('#mode-help-btn').click();
    const modesHelp = doc.querySelector('#modes-help-modal');
    assert.ok(modesHelp.classList.contains('show'));
    assert.ok(modesHelp.querySelector('.pretzel-diagram svg'));
    assert.match(modesHelp.textContent, /1 → 2 → 3 → 4/);
    modesHelp.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
    assert.equal(modesHelp.classList.contains('show'), false, 'outside tap closes #modes-help-modal');

    // Launch Pretzel run: 100 HP fixed, difficulty 1, live chain-tip shows diagonal X crossings!
    doc.querySelector('#region-emblem-launch').click();
    assert.equal(b.raid.state.mode, 'pretzel');
    assert.equal(b.raid.state.difficulty, 1);
    assert.equal(b.raid.state.hero.maxHp, 100);
    assert.match(doc.querySelector('#mode-badge').textContent, /Крендель/);

    // Place 4 coins in a 2x2 square (0, 1, 6, 7) and draw an X crossing: 0 -> 7 -> 1 -> 6.
    for (const idx of [0, 1, 6, 7]) b.raid.state.board[idx] = { type: 'coin' };
    b.raid.tryExtendChain(0);
    b.raid.tryExtendChain(7);
    b.raid.tryExtendChain(1);
    b.raid.tryExtendChain(6);
    assert.match(doc.querySelector('#chain-tip').textContent, /1 перекр\. \(\+1 оч\.\)/);
    b.raid.clearChain();

    // Switch to Sprint and launch: HUD shows X/100 turns!
    doc.querySelector('#mode-select').value = 'sprint';
    b.raid.newGame(3053);
    assert.equal(b.raid.state.mode, 'sprint');
    assert.match(doc.querySelector('#mode-badge').textContent, /Спринт · 0\/100/);
    assert.match(doc.querySelector('#status-line').textContent, /0\/100/);

    // Returning to garage shows colored per-mode resume buttons (Sprint + Pretzel both preserved, never "прежние правила").
    b.raid.showClassPicker();
    const bar = doc.querySelector('#picker-resume-bar');
    assert.equal(bar.hidden, false);
    assert.equal(bar.dataset.count, '2');
    assert.match(bar.textContent, /⚡ Спринт/);
    assert.match(bar.textContent, /🥨 Крендель/);
    assert.doesNotMatch(bar.textContent, /прежние правила/);

    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech combat cheatsheet: ? button opens translucent live cheatsheet for mode, pilot and on-board special enemies', async () => {
  const b = await openMagitech({ seed: 4052 });
  try {
    const win = b.dom.window, doc = win.document;
    const btn = doc.querySelector('#settings-btn');
    assert.equal(btn.getAttribute('aria-label'), 'Шпаргалка боя');
    assert.equal(doc.querySelector('#game-settings-title').textContent, 'Шпаргалка');

    // Place a Fire special enemy (type 7) and a Lich phylactery on the board.
    b.raid.state.board[0] = { type: 'skull', skull: Object.assign(b.raid.makeSkull(false, true, 7), { hp: 30, maxHp: 30 }) };
    b.raid.state.board[1] = { type: 'skull', skull: Object.assign(b.raid.makeSkull(true, false, 32), { hp: 10, maxHp: 10, phylactery: true }) };

    btn.click();
    const sheet = doc.querySelector('#combat-cheatsheet');
    assert.equal(doc.querySelector('#game-settings').hidden, false);
    assert.match(sheet.textContent, /Не оглядываясь/);
    assert.match(sheet.textContent, /Авантюрист/);
    assert.match(sheet.textContent, /Огненный/);
    assert.match(sheet.textContent, /Филактерий Лича/);

    // Collapsed quick-settings drawer keeps sound/music toggles accessible.
    const details = doc.querySelector('.cheatsheet-settings-details');
    assert.ok(details && !details.open);
    assert.ok(details.querySelector('#sound-on') && details.querySelector('#music-on'));

    // "Анимированный гайд" button transitions smoothly to #beginner-guide.
    doc.querySelector('#cheatsheet-guide-btn').click();
    assert.equal(doc.querySelector('#game-settings').hidden, true);
    assert.ok(doc.querySelector('#beginner-guide').classList.contains('show'));
    doc.querySelector('#guide-close').click();

    // Pretzel mode shows the compact X-crossing SVG diagram inside the cheatsheet.
    doc.querySelector('#mode-select').value = 'pretzel';
    b.raid.newGame(4053);
    btn.click();
    assert.ok(sheet.querySelector('.cs-pretzel-svg'));
    assert.match(sheet.textContent, /Крендель/);
    doc.querySelector('#settings-close').click();

    // Sprint mode shows remaining turns to 100.
    doc.querySelector('#mode-select').value = 'sprint';
    b.raid.newGame(4054);
    b.raid.state.turn = 37;
    btn.click();
    assert.match(sheet.textContent, /Ход 37\/100 \(ост\. 63\)/);
    doc.querySelector('#settings-close').click();

    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech stats modal: compact 2-tab layout without combat-HUD duplicates, gear chips and X close', async () => {
  const b = await openMagitech({ seed: 5052 });
  try {
    const win = b.dom.window, doc = win.document;
    b.raid.state.classConfig = { ...b.raid.state.classConfig, perks: ['Unexpected'], flaws: ['Confused'] };
    doc.querySelector('#stats-btn').click();
    const modal = doc.querySelector('#modal');
    assert.ok(modal.classList.contains('show'));
    assert.ok(modal.classList.contains('stats-mode'));
    assert.equal(doc.querySelector('#modal-x-close').hidden, false);

    // 2 tabs: Параметры (default) and Снаряжение (5).
    const paramsTab = modal.querySelector('.stats-tab[data-stats-tab="params"]');
    const gearTab = modal.querySelector('.stats-tab[data-stats-tab="gear"]');
    const paramsPane = modal.querySelector('.stats-pane[data-stats-pane="params"]');
    const gearPane = modal.querySelector('.stats-pane[data-stats-pane="gear"]');
    assert.equal(paramsTab.getAttribute('aria-selected'), 'true');
    assert.equal(paramsPane.hidden, false);
    assert.equal(gearPane.hidden, true);

    // No combat-HUD duplicates; has pilot, traits, tile yields, defense & 4 core stats.
    assert.match(paramsPane.textContent, /Пилот/);
    assert.match(paramsPane.textContent, /Пассивы меха/);
    assert.match(paramsPane.textContent, /Изъяны меха/);
    const traitTrigger = paramsPane.querySelector('button[data-stats-info="traits"]');
    assert.ok(traitTrigger, 'active passive/flaw rows are accessible as detail buttons');
    traitTrigger.click();
    const details = modal.querySelector('#stats-info-modal');
    assert.ok(details, 'trait detail popup opens over stats without replacing the combat modal');
    assert.equal(details.getAttribute('aria-modal'), 'true');
    assert.equal(details.querySelectorAll('.stats-info-entry').length, 3, 'one popup combines pilot, passive and flaw details');
    assert.ok(details.querySelector('.stats-info-entry p').textContent.length > 0, 'description is shown in full');
    assert.deepEqual([...details.querySelectorAll('.stats-info-entry h4')].map(node => node.textContent), ['Наёмник', 'Неожиданность', 'Растерянность']);
    const combinedText = details.textContent;
    details.querySelector('.stats-info-close').click();
    assert.equal(modal.querySelector('#stats-info-modal'), null);
    const pilotTrigger = paramsPane.querySelector('[data-stats-info="pilot"]');
    assert.ok(pilotTrigger, 'pilot preview opens the same combined details popup');
    pilotTrigger.click();
    assert.equal(modal.querySelector('#stats-info-modal').textContent, combinedText);
    modal.querySelector('#stats-info-modal .stats-info-close').click();
    assert.equal(paramsPane.querySelectorAll('.stats-tile').length, 4);
    assert.equal(paramsPane.querySelectorAll('.stats-core-cell').length, 4);

    // Switch to Gear tab: 5 cards with icons and bonus chips.
    gearTab.click();
    assert.equal(gearTab.getAttribute('aria-selected'), 'true');
    assert.equal(gearPane.hidden, false);
    assert.equal(paramsPane.hidden, true);
    assert.equal(gearPane.querySelectorAll('.gear-card').length, 5);
    assert.equal(gearPane.querySelectorAll('.gear-card .gear-icon').length, 5);
    assert.ok(gearPane.querySelectorAll('.gear-chip').length >= 5);

    // Close via X button.
    doc.querySelector('#modal-x-close').click();
    assert.equal(modal.classList.contains('show'), false);
    assert.equal(b.raid.state.pendingModal, null);

    // Tapping #hud-trophy opens read-only trophy legend & live status modal.
    doc.querySelector('#hud-trophy').click();
    assert.ok(modal.classList.contains('show'));
    assert.ok(modal.classList.contains('stats-mode'));
    assert.equal(b.raid.state.pendingModal, 'trophy-info');
    assert.equal(doc.querySelector('#modal-x-close').hidden, false);
    assert.match(doc.querySelector('#modal-title').textContent, /ТРОФЕИ/);
    assert.equal(modal.querySelectorAll('.trophy-legend-grid .stats-tile').length, 4);
    assert.match(modal.textContent, /Что значат символы/);
    doc.querySelector('#modal-x-close').click();
    assert.equal(modal.classList.contains('show'), false);
    assert.equal(b.raid.state.pendingModal, null);

    // Mandatory level modal hides #modal-x-close.
    b.raid.state.hero.xp = 100;
    b.raid.checkLevelUp();
    assert.equal(b.raid.state.pendingModal, 'level');
    assert.equal(doc.querySelector('#modal-x-close').hidden, true);

    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech reward audio: levelup, shopopen, upgrade on modal open and check on confirmation', async () => {
  const played = [], paused = [];
  let unlock = null;
  const b = await openMagitech({ seed: 5055, setup(w) {
    const origAdd = w.document.addEventListener.bind(w.document);
    w.document.addEventListener = function (name, fn, opts) {
      if (name === 'pointerdown' && fn.name === 'unlockMaterialAudio') unlock = () => fn({ isTrusted: true });
      return origAdd(name, fn, opts);
    };
  } });
  try {
    const win = b.dom.window, doc = win.document;
    // Verify versioned asset URLs for all 4 clips.
    const expected = {
      'raid-check': /^miniapp_preview\/assets\/check\.mp3\?v=[0-9a-f]{12}$/,
      'raid-shop-open': /^miniapp_preview\/assets\/shopopen\.mp3\?v=[0-9a-f]{12}$/,
      'raid-level-up': /^miniapp_preview\/assets\/levelup\.mp3\?v=[0-9a-f]{12}$/,
      'raid-upgrade': /^miniapp_preview\/assets\/upgrade\.mp3\?v=[0-9a-f]{12}$/,
    };
    for (const [id, re] of Object.entries(expected)) {
      const clip = doc.getElementById(id);
      assert.ok(clip, `missing audio element #${id}`);
      assert.match(clip.getAttribute('src') || '', re);
      clip.play = () => { played.push(id); return Promise.resolve(); };
      clip.pause = () => { paused.push(id); };
    }
    assert.ok(unlock, 'captured unlockMaterialAudio listener');
    unlock();

    // 1. Level up modal open -> levelup.mp3; confirm 2 picks -> check.mp3.
    b.raid.state.hero.xp = 100;
    b.raid.checkLevelUp();
    assert.deepEqual(played, ['raid-level-up']);
    const lvCards = [...doc.querySelectorAll('#modal-body .lv-card')];
    lvCards[0].click(); lvCards[1].click();
    doc.querySelector('#modal-body .lv-confirm').click();
    assert.deepEqual(played, ['raid-level-up', 'raid-check']);

    // 2. Shop open at 100 coins -> shopopen.mp3; buy item -> check.mp3.
    b.raid.state.hero.gold = 100;
    b.raid.checkGoldBox();
    assert.deepEqual(played, ['raid-level-up', 'raid-check', 'raid-shop-open']);
    doc.querySelector('#modal-body .shop-item').click();
    assert.deepEqual(played, ['raid-level-up', 'raid-check', 'raid-shop-open', 'raid-check']);

    // 3. Upgrade open -> upgrade.mp3; pick upgrade -> check.mp3.
    b.raid.state.upgradeBar = 100;
    b.raid.checkUpgradeBar();
    assert.deepEqual(played, ['raid-level-up', 'raid-check', 'raid-shop-open', 'raid-check', 'raid-upgrade']);
    doc.querySelector('#modal-body .lv-card').click();
    assert.deepEqual(played, ['raid-level-up', 'raid-check', 'raid-shop-open', 'raid-check', 'raid-upgrade', 'raid-check']);

    // 4. Sound muted -> stops clips and stays silent.
    paused.length = 0;
    const soundOn = doc.getElementById('sound-on');
    soundOn.checked = false;
    soundOn.dispatchEvent(new win.Event('change'));
    for (const id of Object.keys(expected)) assert.ok(paused.includes(id), `mute stops #${id}`);
    b.raid.state.hero.gold = 100;
    b.raid.checkGoldBox();
    assert.equal(played.length, 6);

    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech per-mode saves: Classic, Sprint and Pretzel keep independent save slots and colored resume buttons in garage', async () => {
  let b = await openMagitech({ start: false, seed: 6061 });
  try {
    let win = b.dom.window, doc = win.document;
    win.localStorage.setItem(magitechKey('raid:guideSeen'), '1');

    // 1. Start Classic, advance to turn 14, save.
    doc.querySelector('#mode-select').value = 'classic';
    b.raid.newGame(6061);
    b.raid.state.turn = 14;
    assert.equal(b.raid.saveRun(), true);

    // 2. Switch to garage & launch Sprint via region screen — empty Sprint slot starts immediately WITHOUT overwrite confirmation!
    b.raid.showClassPicker();
    doc.querySelector('.picker-card-btn[data-class-id="adventurer"]').click();
    doc.querySelector('.mech-go-button').click();
    doc.querySelector('.mode-pill[data-raid-mode="sprint"]').click();
    doc.querySelector('#region-emblem-launch').click();
    assert.equal(doc.querySelector('#restart-modal').classList.contains('show'), false, 'starting Sprint must not ask to overwrite Classic');
    assert.equal(b.raid.state.mode, 'sprint');
    b.raid.state.turn = 7;
    assert.equal(b.raid.saveRun(), true);

    // 3. Launch Pretzel — also starts without overwrite confirmation!
    b.raid.showClassPicker();
    doc.querySelector('.picker-card-btn[data-class-id="adventurer"]').click();
    doc.querySelector('.mech-go-button').click();
    doc.querySelector('.mode-pill[data-raid-mode="pretzel"]').click();
    doc.querySelector('#region-emblem-launch').click();
    assert.equal(doc.querySelector('#restart-modal').classList.contains('show'), false);
    assert.equal(b.raid.state.mode, 'pretzel');
    b.raid.state.turn = 3;
    assert.equal(b.raid.saveRun(), true);

    // 4. Open garage: heading "Продолжить" + 3 vertical portrait resume cards with exact mode names above and mech + turn inside!
    b.raid.showClassPicker();
    const section = doc.querySelector('#picker-resume-section');
    const bar = doc.querySelector('#picker-resume-bar');
    assert.equal(section.hidden, false);
    assert.equal(doc.querySelector('#picker-resume-heading').textContent.trim(), 'Продолжить');
    assert.equal(bar.hidden, false);
    assert.equal(bar.dataset.count, '3');
    assert.equal(bar.style.getPropertyValue('--resume-cols'), '3');
    const btns = [...bar.querySelectorAll('.picker-resume-btn')];
    assert.deepEqual(btns.map(n => n.dataset.resumeMode), ['classic', 'sprint', 'pretzel']);
    assert.deepEqual(btns.map(n => n.dataset.resumeClass), ['adventurer', 'adventurer', 'adventurer']);
    assert.match(btns[0].querySelector('.resume-mode-caption').textContent, /Не оглядываясь/);
    assert.doesNotMatch(btns[0].textContent, /Классика|Продолжить/);
    assert.match(btns[1].querySelector('.resume-mode-caption').textContent, /Спринт/);
    assert.match(btns[2].querySelector('.resume-mode-caption').textContent, /Крендель/);
    for (const btn of btns) {
      const img = btn.querySelector('.resume-plate .resume-mech-img');
      assert.ok(img, 'every vertical resume card renders its mech portrait inside the plate');
      assert.match(img.getAttribute('src'), /miniapp_preview\/assets\/mech_adventurer\.webp$/);
    }
    assert.equal(btns[0].querySelector('.resume-turn').textContent, 'Ход 14');
    assert.equal(btns[1].querySelector('.resume-turn').textContent, 'Ход 7/100');
    assert.equal(btns[2].querySelector('.resume-turn').textContent, 'Ход 3');

    // 5. Clicking Sprint button resumes Sprint at turn 7 without losing Classic or Pretzel!
    btns[1].click();
    assert.equal(b.raid.state.mode, 'sprint');
    assert.equal(b.raid.state.turn, 7);

    // 6. Clicking Classic button from garage resumes Classic at turn 14!
    b.raid.showClassPicker();
    doc.querySelector('#picker-resume-bar .picker-resume-btn[data-resume-mode="classic"]').click();
    assert.equal(b.raid.state.mode, 'classic');
    assert.equal(b.raid.state.turn, 14);

    // 7. Reopening the app preserves all 3 independent slots and renders 3 resume buttons.
    b = await reopenMagitech(b);
    win = b.dom.window; doc = win.document;
    const barAfter = doc.querySelector('#picker-resume-bar');
    assert.equal(barAfter.hidden, false);
    assert.equal(barAfter.dataset.count, '3');
    assert.equal(b.raid.savedRunInfo('classic').turn, 14);
    assert.equal(b.raid.savedRunInfo('sprint').turn, 7);
    assert.equal(b.raid.savedRunInfo('pretzel').turn, 3);

    // 8. Requesting a new Classic run DOES ask confirmation and clarifies other modes stay intact.
    doc.querySelector('.picker-card-btn[data-class-id="adventurer"]').click();
    doc.querySelector('.mech-go-button').click();
    doc.querySelector('.mode-pill[data-raid-mode="classic"]').click();
    doc.querySelector('#region-emblem-launch').click();
    assert.equal(doc.querySelector('#restart-modal').classList.contains('show'), true);
    assert.match(doc.querySelector('#restart-confirm-text').textContent, /Остальные режимы сохранятся/);

    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech combat polish: Meat Shield interception preview, Mage Teleport scroll clears Unstable without removing swords, explosive bomb art', async () => {
  let b = await openMagitech({ start: false, seed: 7171, saved: { [magitechKey('raid:classLevels')]: JSON.stringify({ mage: 1 }), [magitechKey('raid:guideSeen')]: '1' } });
  try {
    const win = b.dom.window, doc = win.document;
    const r = b.raid;
    doc.querySelector('.picker-card-btn[data-class-id="mage"]').click();
    doc.querySelector('.mech-go-button').click();
    doc.querySelector('#region-emblem-launch').click();
    const s = r.state;
    assert.equal(s.classId, 'mage');

    // 1. Meat Shield (type 30) outside chain intercepts damage and shows accurate preview + board highlight.
    for (let i = 0; i < 36; i++) s.board[i] = { type: 'coin' };
    s.board[0] = { type: 'sword' };
    s.board[1] = { type: 'sword' };
    s.board[2] = { type: 'sword' };
    s.board[35] = { type: 'skull', skull: Object.assign(r.makeSkull(true), { type: 30, special: true, hp: 50, maxHp: 50, def: 2, atk: 1 }) };
    s.hero.weaponDamage = 5;
    r.tryExtendChain(0); r.tryExtendChain(1); r.tryExtendChain(2);
    const tipText = doc.querySelector('#chain-tip').textContent;
    assert.match(tipText, /Бурдюк перехват/);
    assert.match(tipText, /−13 HP, ост\. 37/);
    assert.equal(doc.querySelector('.cell[data-idx="35"]').classList.contains('meat-intercept'), true);

    // Lethal interception highlights Meat Shield as lethal!
    s.board[35].skull.hp = 10;
    s.selected = []; s.chainType = null;
    r.tryExtendChain(0); r.tryExtendChain(1); r.tryExtendChain(2);
    assert.match(doc.querySelector('#chain-tip').textContent, /Бурдюк перехват: убит!/);
    assert.equal(doc.querySelector('.cell[data-idx="35"]').classList.contains('lethal'), true);
    s.selected = []; s.chainType = null;

    // 2. Explosive potion uses bomb art with fuse spark/embers and no corner ::before badge.
    s.board[4] = { type: 'potion' };
    r.installSkillOption(r.prepareSkillOption('explosive'));
    s.skillCooldowns.explosive = 0;
    r.activateSkill('explosive');
    const expCell = doc.querySelector('.cell[data-idx="4"]');
    assert.ok(expCell.querySelector('image[href*="raid_potion_explosive.webp"]'));
    assert.ok(expCell.querySelector('[data-potion="explosive"] .potion-sparkle'));
    assert.ok(expCell.querySelector('.explosive-ember'));

    // 3. Teleport (skill & purchased scroll) on Mage clears Unstable enemy and never strips swords!
    s.board[10] = { type: 'skull', skull: Object.assign(r.makeSkull(true), { type: 19, special: true, countdown: 1, hp: 99, maxHp: 99 }) };
    s.board[11] = { type: 'trophy' };
    r.installSkillOption(r.prepareSkillOption('teleport'));
    s.skillCooldowns.teleport = 0;
    r.activateSkill('teleport');
    assert.equal(s.board.some(c => c.type === 'skull'), false, 'Teleport must move to a new room with zero enemies');
    assert.equal(s.board[11].type, 'trophy', 'Teleport preserves existing trophy on board');
    assert.ok(s.board.some(c => c.type === 'sword'), 'Teleport on Mage keeps swords in the new room');

    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech localization #58: Boss is Titan (not Lich), renamed enemies, skills and modifiers render cleanly', async () => {
  const b = await openMagitech({ start: true });
  try {
    const doc = b.dom.window.document, r = b.raid;
    // 1. Boss modal shows БОСС · ТИТАН without mentioning Lich
    const bossSkull = r.makeSkull(true, false, 1);
    r.showSkullModal(bossSkull);
    const bossTitle = doc.querySelector('#modal-title').textContent;
    const bossBody = doc.querySelector('#modal-body').textContent;
    assert.equal(bossTitle, 'БОСС · ТИТАН');
    assert.match(bossBody, /Титан — босс: никаких хитрых фокусов, зато атака ×3, броня ×3 и HP ×6/);
    assert.doesNotMatch(bossBody, /Лич/i);
    doc.querySelector('#modal-body .btn').click();

    // 2. Renamed special enemy (Devourer -> Пожиратель)
    const devSkull = r.makeSkull(false, true, 28);
    r.showSkullModal(devSkull);
    assert.equal(doc.querySelector('#modal-title').textContent, 'ОСОБЫЙ · ПОЖИРАТЕЛЬ');
    assert.match(doc.querySelector('#modal-body').textContent, /откусывает один шаг улучшения/);
    doc.querySelector('#modal-body .btn').click();

    // 3. No leftover legacy awkward names in player-facing source dictionaries
    const fs = require('node:fs'), path = require('node:path');
    const js = fs.readdirSync(path.join(__dirname, 'src')).filter(f => f.endsWith('.js')).sort().map(f => fs.readFileSync(path.join(__dirname, 'src', f), 'utf8')).join('\n');
    const dicts = js.slice(js.indexOf('export const ENEMY_FEATS = {'), js.indexOf('export const ITEM_SLOTS = ['));
    for (const bad of ['Съедобный', 'Трамплящий', 'Трамплев', 'Бронебойный', 'Загрязнитель', 'Ка-Ми-Казе', 'Сок (лечение)', "'Сок'", 'Воллей']) {
      assert.equal(dicts.includes(bad), false, `legacy label ${bad} removed from dictionaries`);
    }
    for (const good of ['Пожиратель', 'Хруст', 'Панцирник', 'Бронелом', 'Бурдюк', 'Колючка', 'Знахарь', 'Стужа', 'Подрывник', 'Едкий', 'Антимаг', 'Зеркальник', 'Военный налог', 'Черепаха!', 'Сдать оружие!', 'Хлобысь!', 'Это всё моё!', 'Джекпот', 'Изгнать!', 'Разжаловать!', 'Вампиризм', 'Ослабление', 'Ускорение КД', 'Апгрейд за щит']) {
      assert.ok(dicts.includes(good), `new label ${good} present in dictionaries`);
    }

    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech history #59: compact icon-rich tabs, mech heads, skill medallions, info toggle and non-scrolling outer card', async () => {
  const savedHistory = JSON.stringify({
    format: 'lunapark-raid-magitech-history',
    version: 1,
    revision: 1,
    records: [
      [],
      [{
        id: 'run-demo-1', type: 1, classId: 'adventurer', difficulty: 1, turn: 321,
        xp: 930, gold: 984, upgrade: 700, score: 3235, kills: 120, won: false,
        finishedAt: Date.UTC(2026, 10, 24),
        skills: [{ id: 'dazzle', level: 1 }, { id: 'heal', level: 1 }, { id: 'enchant', level: 1 }],
        pretzel: null,
      }],
      [], [], [], [],
    ],
    classes: Object.fromEntries(['adventurer', 'barbarian', 'mage', 'ranger', 'rogue', 'paladin', 'priest', 'raider', 'warrior', 'assassin']
      .map(id => [id, { games: id === 'adventurer' ? 3 : 0, kills: id === 'adventurer' ? 120 : 0, best: [id === 'adventurer' ? 3235 : 0, 0, 0] }])),
    completed: ['run-demo-1'],
    last: { type: 1, index: 0, id: 'run-demo-1' },
    achievements: { version: 1, progress: { 1: 100, 2: 40 }, runs: [] },
  });
  const b = await openMagitech({ start: false, saved: { [magitechKey('raid:history')]: savedHistory } });
  try {
    const doc = b.dom.window.document, w = b.dom.window;
    doc.querySelector('#picker-history').click();
    assert.equal(doc.querySelector('#history-modal').hidden, false);

    // Outer card never scrolls; only inner .history-body scrolls
    const cardStyle = w.getComputedStyle(doc.querySelector('.history-card'));
    const bodyStyle = w.getComputedStyle(doc.querySelector('#history-body'));
    assert.equal(cardStyle.overflow, 'hidden');
    assert.equal(bodyStyle.overflowY, 'auto');

    // Status banner is hidden when history is healthy ('saved')
    assert.equal(doc.querySelector('#history-status').hidden, true);

    // Record card renders rank medal, mech head portrait, metric icons and mini glossy skill medallions
    const card = doc.querySelector('.history-run-card');
    assert.ok(card, 'run card rendered');
    assert.ok(card.querySelector('.hr-rank.rank-1'), 'gold rank 1 badge');
    assert.match(card.querySelector('.hr-mech-img').getAttribute('src'), /mech_head_adventurer\.webp/);
    assert.equal(card.querySelectorAll('.hr-skill-chip .module-glyph').length, 3, 'all 3 glossy skill medallions rendered');
    assert.match(card.textContent, /Военный налог/);

    // Info button toggles rules box cleanly
    const infoBtn = doc.querySelector('#history-info-btn'), rulesBox = doc.querySelector('#history-rules-box');
    assert.equal(rulesBox.hidden, true);
    infoBtn.click();
    assert.equal(rulesBox.hidden, false);
    assert.equal(infoBtn.getAttribute('aria-expanded'), 'true');

    // Switching category chips (e.g. Sprint / Pretzel) syncs #history-type
    doc.querySelector('[data-history-type="4"]').click();
    assert.equal(doc.querySelector('#history-type').value, '4');
    assert.ok(doc.querySelector('.history-empty'), 'empty state rendered for Sprint');

    // Switching to Mechs tab shows compact mech rows with portraits
    doc.querySelector('[data-history-section="classes"]').click();
    assert.equal(doc.querySelector('#history-section').value, 'classes');
    assert.equal(doc.querySelectorAll('.history-mech-card').length, 10);
    assert.equal(doc.querySelector('#history-type-chips').hidden, true);

    // Switching to Achievements tab shows overview progress bar & filter chips
    doc.querySelector('[data-history-section="achievements"]').click();
    assert.equal(doc.querySelector('#history-section').value, 'achievements');
    assert.equal(doc.querySelector('#achievement-filter-chips').hidden, false);
    assert.ok(doc.querySelector('.ach-overview-bar > span'));
    doc.querySelector('[data-ach-filter="unlocked"]').click();
    assert.equal(doc.querySelectorAll('.achievement-record').length, 1);

    // X button closes cleanly
    doc.querySelector('#history-close').click();
    assert.equal(doc.querySelector('#history-modal').hidden, true);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech difficulty #60: Harder (difficulty 3) unlocked end-to-end (76/77 achievements, 6 history categories) and garage/menu drop duplicate Achievements button', async () => {
  const b = await openMagitech({ start: false });
  try {
    const doc = b.dom.window.document, r = b.raid;

    // 1. Garage & pause menu hide duplicate Achievements button
    assert.equal(doc.querySelector('#picker-achievements').hidden, true);
    assert.equal(doc.querySelector('#menu-achievements').hidden, true);
    const visibleGarageTools = [...doc.querySelectorAll('.picker-tools > *')].filter(n => !n.hidden);
    assert.deepEqual(visibleGarageTools.map(node => node.id), ['picker-advent', 'picker-wardrobe', 'picker-guide', 'picker-history']);
    assert.equal(visibleGarageTools.length, 4, 'all gameplay tools remain visible in one row; updates and settings live in the top bar');
    assert.deepEqual([...doc.querySelectorAll('.garage-topbar > *')].map(node => node.id), ['raid-lang-toggle', 'picker-updates', 'picker-visual', 'raid-exit-toggle'], 'top bar contains exactly language, updates, settings and exit');
    const garageCss = require('node:fs').readFileSync(require('node:path').join(root, 'miniapp_preview/raid_magitech.css'), 'utf8');
    assert.match(garageCss, /\.class-picker:not\(\.region-mode-open\) \.picker-tools\s*\{[^}]*grid-template-columns:repeat\(4,minmax\(0,1fr\)\)/);

    // 2. All 4 difficulties exist in #difficulty-select and 6 categories in #history-type
    const diffOpts = [...doc.querySelector('#difficulty-select').options].map(o => o.value);
    assert.deepEqual(diffOpts, ['0', '1', '2', '3']);
    const histOpts = [...doc.querySelector('#history-type').options].map(o => o.value);
    assert.deepEqual(histOpts, ['0', '1', '2', '3', '4', '5']);
    assert.equal(doc.querySelectorAll('#history-type-chips .history-chip').length, 6);

    // 3. Achievements #70 and #71 are now available (all 77 of 77 since #63)
    const ach = r.getLocalAchievements();
    assert.equal(ach.available, 77);
    assert.equal(ach.total, 77);
    assert.equal(ach.catalog.find(a => a.id === 45).available, true);
    assert.equal(ach.catalog.find(a => a.id === 70).available, true);
    assert.equal(ach.catalog.find(a => a.id === 71).available, true);

    // 4. Starting and persisting a Harder (difficulty 3) run succeeds and restores difficulty 3
    doc.querySelector('#difficulty-select').value = '3';
    r.newGame('adventurer');
    assert.equal(r.state.difficulty, 3);
    assert.equal(r.saveRun(), true);
    assert.equal(r.resumeSavedRun('classic'), true);
    assert.equal(r.state.difficulty, 3);

    // 5. Mechs tab renders 3 best-score columns (Норма / Сложный / Кошмар) without abbreviations
    doc.querySelector('#menu-btn').click();
    doc.querySelector('#menu-history').click();
    doc.querySelector('[data-history-section="classes"]').click();
    const dtLabels = [...doc.querySelector('.history-mech-card .history-bests').querySelectorAll('dt')].map(n => n.textContent);
    assert.deepEqual(dtLabels, ['Норма', 'Сложный', 'Кошмар']);
    assert.equal(doc.querySelector('[data-history-type="3"]').textContent, 'Кошмар');

    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('Garage Wardrobe is a standalone visible tool, separate from Advent tabs and branding', async () => {
  const b = await openMagitech({ start: false, setup(w) { wardrobeClock(w, '2026-12-15T12:00:00Z'); } });
  try {
    const doc = b.dom.window.document;
    const wardrobeButton = doc.querySelector('#picker-wardrobe');
    assert.ok(wardrobeButton && !wardrobeButton.hidden);
    wardrobeButton.click();
    const modal = doc.querySelector('#advent-modal');
    assert.ok(modal.classList.contains('show'));
    assert.ok(modal.classList.contains('wardrobe-mode'));
    assert.equal(doc.querySelector('#advent-modal-title').textContent, 'Облик');
    assert.equal(doc.querySelector('#advent-modal-kicker').textContent, 'АНГАР · КОСМЕТИКА');
    assert.equal(doc.querySelector('#advent-close').getAttribute('aria-label'), 'Закрыть Облик');
    assert.equal(modal.querySelector('.advent-tabs').hidden, true);
    assert.equal(modal.querySelector('#advent-winter-music-btn').hidden, true);
    assert.ok(modal.querySelector('.wardrobe-intro'));
    assert.equal(modal.querySelector('[data-tab="wardrobe"]'), null, 'Wardrobe is no longer nested among Advent tabs');
    doc.querySelector('#advent-close').click();
    doc.querySelector('#picker-advent').click();
    assert.ok(modal.classList.contains('show'));
    assert.equal(modal.classList.contains('wardrobe-mode'), false);
    assert.equal(doc.querySelector('#advent-modal-title').textContent, 'Зимний Адвент и Контракт дня');
    assert.equal(modal.querySelectorAll('.advent-tab').length, 2);
    assert.equal(modal.querySelector('.advent-tabs').hidden, false);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech class editor #61: 3 accordion cards with portraits, full trait descriptions, 20 glossy skill medallions, growth (i) and hidden music toggle', async () => {
  const b = await openMagitech({
    start: false,
    saved: { [magitechKey('raid:classLevels')]: JSON.stringify({ adventurer: 1, mage: 5, barbarian: 5 }) },
  });
  try {
    const doc = b.dom.window.document, r = b.raid;

    assert.equal(r.openClassEditor('mage'), true);
    assert.equal(doc.querySelector('#class-editor').hidden, false);
    assert.equal(doc.querySelector('#class-picker').classList.contains('editor-mode-open'), true, 'music toggle hidden while editor is open');
    assert.equal(doc.querySelector('#class-editor-title').textContent, 'Маг');
    assert.equal(doc.querySelector('#class-editor-level').textContent, 'Ур. 5/10');
    assert.match(doc.querySelector('#class-editor-avatar').getAttribute('src'), /mech_head_mage\.webp/);

    // Growth milestones toggle (i)
    const infoBtn = doc.querySelector('#class-editor-info-btn'), growth = doc.querySelector('#class-editor-growth');
    assert.equal(growth.hidden, true);
    infoBtn.click();
    assert.equal(growth.hidden, false);
    assert.equal(growth.querySelectorAll('li.is-done').length, 4, 'levels 1, 2, 3 and 5 marked done');

    // 3 accordion cards rendered — mutually exclusive on toggle
    const accs = doc.querySelectorAll('#class-editor-fields > details.ce-acc');
    assert.equal(accs.length, 3);
    assert.equal(accs[0].open, true);
    assert.equal(accs[1].open, false);
    assert.equal(accs[2].open, false);

    // 1. Pilot card: clicking Barbarian's pilot (Orc / Штурмовик) updates draft and synced select
    const orcBtn = doc.querySelector('.ce-pilot-option[data-race="Orc"]');
    assert.ok(orcBtn && !orcBtn.disabled, 'unlocked donor pilot clickable');
    orcBtn.click();
    assert.equal(doc.querySelector('#class-editor select[data-kind="race"]').value, 'Orc');
    assert.equal(doc.querySelector('#ce-pilot-sum-name').textContent, 'Штурмовик');
    assert.match(doc.querySelector('.ce-pilot-nemesis').textContent, /Едкий/);

    // Opening accordion 2 collapses accordion 1 automatically
    accs[1].open = true;
    accs[1].dispatchEvent(new b.dom.window.Event('toggle'));
    assert.equal(accs[0].open, false, 'opening traits collapses pilot');
    assert.equal(accs[1].open, true);

    // 2. Perks & Flaws card: luxury medallion tiles + inline medallion picker (no visible dropdowns)
    assert.ok(doc.querySelector('.ce-trait-tile.is-fixed [data-trait-art="Gifted"]'), 'fixed perk renders Gifted medallion');
    assert.ok(doc.querySelector('.ce-trait-tile.is-fixed [data-trait-art="Frail"]'), 'fixed flaw renders Frail medallion');
    const perkTile = doc.querySelector('button.ce-trait-tile[data-trait-kind="perks"][data-trait-slot="1"]');
    const flawTile = doc.querySelector('button.ce-trait-tile[data-trait-kind="flaws"][data-trait-slot="1"]');
    assert.ok(perkTile && flawTile, 'open pair 2 has interactive medallion tiles');
    perkTile.click();
    const perkCards = doc.querySelectorAll('.ce-trait-picker .ce-tp-card');
    assert.equal(perkCards.length, 10, 'inline picker shows all 10 perks with medallions');
    assert.equal(doc.querySelectorAll('.ce-trait-picker [data-trait-art]').length, 10);
    doc.querySelector('.ce-trait-picker .ce-tp-card[data-trait-pick="Strong"]').click();
    assert.equal(doc.querySelector('#class-editor select[data-kind="perks"][data-slot="1"]').value, 'Strong');
    assert.equal(doc.querySelector('#class-editor-save').disabled, true, 'unpaired perk disables save');
    assert.match(doc.querySelector('#ce-traits-sum-badge').textContent, /Нужен изъян/);
    assert.equal(flawTile.classList.contains('is-needs-flaw'), true);
    flawTile.click();
    assert.equal(doc.querySelectorAll('.ce-trait-picker .ce-tp-card').length, 10, 'inline picker shows all 10 flaws with medallions');
    doc.querySelector('.ce-trait-picker .ce-tp-card[data-trait-pick="Reckless"]').click();
    assert.equal(doc.querySelector('#class-editor select[data-kind="flaws"][data-slot="1"]').value, 'Reckless');
    assert.equal(doc.querySelector('#class-editor-save').disabled, false);
    assert.ok(perkTile.querySelector('[data-trait-art="Strong"]'));
    assert.ok(flawTile.querySelector('[data-trait-art="Reckless"]'));

    // Opening accordion 3 collapses accordion 2 automatically
    accs[2].open = true;
    accs[2].dispatchEvent(new b.dom.window.Event('toggle'));
    assert.equal(accs[1].open, false, 'opening skills collapses traits');
    assert.equal(accs[2].open, true);

    // 3. Skills card: 20 glossy medallions + inline replacement picker
    const tiles = doc.querySelectorAll('.ce-skill-tile');
    assert.equal(tiles.length, 20);
    assert.equal(tiles[0].disabled, true, 'native slot 0 is fixed');
    tiles[1].click();
    const picker = doc.querySelector('.ce-skill-picker');
    assert.equal(picker.hidden, false);
    const pickable = [...picker.querySelectorAll('.ce-sp-item:not(:disabled)')].find(el => !el.classList.contains('is-selected'));
    assert.ok(pickable, 'can pick a replacement skill');
    pickable.click();
    assert.match(doc.querySelector('#class-replacement-count').textContent, /Заменено 1 из 4/);
    assert.equal(tiles[1].classList.contains('is-replaced'), true);

    // Save persists changes and closes editor cleanly (restoring music toggle)
    doc.querySelector('#class-editor-save').click();
    assert.equal(doc.querySelector('#class-editor').hidden, true);
    assert.equal(doc.querySelector('#class-picker').classList.contains('editor-mode-open'), false);
    assert.equal(r.getClassConfig('mage').race, 'Orc');
    assert.equal(r.getClassConfig('mage').perks[1], 'Strong');
    assert.equal(r.getClassConfig('mage').flaws[1], 'Reckless');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech achievement #63: #45 "Я всё вижу" unlocked on killing Invisible (type 5), persists cleanly and all 77/77 are available', async () => {
  const b = await openMagitech({ start: false });
  try {
    const doc = b.dom.window.document, r = b.raid;

    // 1. All 77 achievements are available; empty "Скрытые" chip is hidden
    const ach = r.getLocalAchievements();
    assert.equal(ach.total, 77);
    assert.equal(ach.available, 77);
    const a45 = ach.catalog.find(a => a.id === 45);
    assert.equal(a45.title, 'Я всё вижу');
    assert.equal(a45.available, true);
    assert.match(a45.description, /Невидимого/);
    assert.equal(doc.querySelector('[data-ach-filter="unavailable"]').hidden, true);

    // 2. Killing Invisible (type 5) on Normal (difficulty 1) awards #45 and saves cleanly
    doc.querySelector('#difficulty-select').value = '1';
    r.newGame(2026);
    const inv = r.makeSkull(false, true, 5);
    inv.hp = 1; inv.def = 0;
    r.state.board[0] = { type: 'sword', uid: 9901 };
    r.state.board[1] = { type: 'sword', uid: 9902 };
    r.state.board[2] = { type: 'skull', skull: inv, uid: 9903 };
    [0, 1, 2].forEach(idx => r.tryExtendChain(idx));
    r.resolveChain();
    await until(() => !r.state.resolving);
    assert.equal(r.state.achievementRun.earned[45], 100, 'killing Invisible grants #45');
    assert.equal(r.saveRun(), true, 'run save accepts #45 without schema error');
    assert.equal(r.resumeSavedRun('classic'), true, 'resuming saved run preserves #45');
    assert.equal(r.state.achievementRun.earned[45], 100);

    // 3. On Easy (difficulty 0) #45 is NOT awarded (consistent with all non-#67 achievements)
    doc.querySelector('#difficulty-select').value = '0';
    r.newGame(2027);
    const invEasy = r.makeSkull(false, true, 5);
    invEasy.hp = 1; invEasy.def = 0;
    r.state.board[0] = { type: 'sword', uid: 9911 };
    r.state.board[1] = { type: 'sword', uid: 9912 };
    r.state.board[2] = { type: 'skull', skull: invEasy, uid: 9913 };
    [0, 1, 2].forEach(idx => r.tryExtendChain(idx));
    r.resolveChain();
    await until(() => !r.state.resolving);
    assert.equal(r.state.achievementRun.earned[45], undefined, 'Easy does not award #45');

    // 4. Equipment bonus caps: quicken disappears from upgrades once S.quicken >= 1, and Stats modal shows МАКС badges
    doc.querySelector('#difficulty-select').value = '1';
    r.newGame(2028);
    const acc = r.state.equipment.find(it => it.slot === 'accessory');
    const wpn = r.state.equipment.find(it => it.slot === 'weapon');
    acc.mods.quicken = 1;
    wpn.mods.xpPerSkull = 2;
    wpn.mods.pierce = 0.45;
    wpn.mods.leech = 0.25;
    r.updateEquipmentStats();
    assert.equal(r.state.quicken, 1);
    for (let i = 0; i < 60; i++) {
      assert.notEqual(r.makeUpgradeOffer('weapon').key, 'quicken', 'quicken excluded globally once active');
      assert.notEqual(r.makeUpgradeOffer('weapon').key, 'leech', 'leech excluded at 25%');
      assert.notEqual(r.makeUpgradeOffer('weapon').key, 'pierce', 'pierce excluded at 95%');
    }
    doc.querySelector('#stats-btn').click();
    const paramsText = doc.querySelector('.stats-pane[data-stats-pane="params"]').textContent;
    assert.match(paramsText, /4\.00.*МАКС/);
    assert.match(paramsText, /95%.*МАКС/);
    assert.match(paramsText, /Вампиризм 25% · МАКС/);
    assert.match(paramsText, /−1 КД · МАКС/);
    doc.querySelector('#modal-x-close').click();

    // 5. Pause menu grid CSS maps #menu-classes (not nonexistent #menu-garage) to span 2
    const styles = [...doc.querySelectorAll('style')].map(s => s.textContent).join('\n');
    assert.match(styles, /\.menu-grid\s*>\s*#menu-classes,/);
    assert.equal(styles.includes('#menu-garage'), false);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech open beta #65: cloud profile sync, monotonic merge, offline queue, and global leaderboard tab', async () => {
  const calls = [];
  const savedHistory = JSON.stringify({
    format: 'lunapark-raid-magitech-history',
    version: 1,
    revision: 1,
    records: [
      [],
      [{
        id: 'local-hist-1', type: 1, classId: 'adventurer', difficulty: 1, turn: 150,
        xp: 400, gold: 500, upgrade: 300, score: 2400, kills: 55, won: false,
        finishedAt: Date.UTC(2026, 10, 26),
        skills: [{ id: 'heal', level: 2 }],
        pretzel: null,
      }],
      [], [], [], [],
    ],
    classes: Object.fromEntries(['adventurer', 'barbarian', 'mage', 'ranger', 'rogue', 'paladin', 'priest', 'raider', 'warrior', 'assassin']
      .map(id => [id, { games: id === 'adventurer' ? 1 : 0, kills: id === 'adventurer' ? 55 : 0, best: [id === 'adventurer' ? 2400 : 0, 0, 0] }])),
    completed: ['local-hist-1'],
    last: { type: 1, index: 0, id: 'local-hist-1' },
    achievements: { version: 1, progress: { 1: 100 }, runs: [] },
  });
  const stub = raidTelegramStub({ overrides: { initDataUnsafe: { user: { id: 88001, first_name: 'Кира' } } } });
  const tgKey = key => `raid:magitech:tg:88001:${key.slice(5)}`;
  const b = await openMagitech({
    start: false,
    url: 'https://raid.test/lunapark-raid-magitech.html?telegram=1&api=https://api.raid.test',
    saved: { [tgKey('raid:history')]: savedHistory },
    setup(window) {
      window.Telegram = { WebApp: stub.tg };
      window.fetch = async (url, opts = {}) => {
        const body = opts.body ? JSON.parse(opts.body) : null;
        calls.push({ url, method: opts.method || 'GET', auth: opts.headers?.Authorization || '', body });
        if (url.endsWith('/api/raid/profile/sync')) {
          return {
            ok: true,
            status: 200,
            async json() {
              return {
                ok: true,
                backfill_imported: 1,
                profile: {
                  class_levels: { adventurer: 2, mage: 4 },
                  achievements_progress: { 1: 100, 12: 100 },
                  classes_stats: { mage: { games: 3, kills: 99, best: [4100, 0, 0] } },
                  class_configs: {},
                  trophy_remaining: 15,
                },
              };
            },
          };
        }
        if (url.includes('/api/raid/leaderboard?category=1')) {
          return {
            ok: true,
            status: 200,
            async json() {
              return {
                ok: true,
                category: 1,
                total_players: 2,
                entries: [
                  { rank: 1, tg_id: 999, display_name: 'Архимаг <X>', class_id: 'mage', difficulty: 1, score: 6100, turn: 240, won: true, is_me: false },
                  { rank: 2, tg_id: 88001, display_name: 'Кира', class_id: 'adventurer', difficulty: 1, score: 2400, turn: 150, won: false, is_me: true },
                ],
                me: { rank: 2, tg_id: 88001, display_name: 'Кира', class_id: 'adventurer', difficulty: 1, score: 2400, turn: 150, won: false, is_me: true },
              };
            },
          };
        }
        return { ok: false, status: 404, async json() { return { ok: false, error: 'not_found' }; } };
      };
    },
  });
  try {
    const doc = b.dom.window.document;
    // Wait for initial cloud sync triggered by connectLocalProfile()
    await b.raid.syncCloudProfileNow();
    const syncCall = calls.find(c => c.url.endsWith('/api/raid/profile/sync'));
    assert.ok(syncCall, 'cloud sync called on Telegram launch');
    assert.match(syncCall.auth, /^tma /);
    assert.equal(syncCall.body.backfill_runs?.length, 1, 'existing local record backfilled');
    // Monotonic cloud merge unlocked Mage level 4 locally without wiping Adventurer
    assert.equal(b.raid.classLevelOf('mage'), 4);
    assert.equal(b.raid.classLevelOf('adventurer'), 2);

    // Clean Open Beta copy — no dev prototype labels in visible hero/footer
    assert.match(doc.querySelector('.raid-edition').textContent, /ОТКРЫТАЯ БЕТА/);
    assert.doesNotMatch(doc.querySelector('.picker-foot').textContent, /тестовой классики/i);

    // Open Records modal -> switch to "Топ" (global leaderboard) tab
    doc.querySelector('#picker-history').click();
    doc.querySelector('[data-history-section="leaderboard"]').click();
    await new Promise(r => setTimeout(r, 20));
    assert.equal(doc.querySelector('#history-section').value, 'leaderboard');
    assert.equal(doc.querySelector('#history-type-chips').hidden, false, '6 category chips remain visible on Топ tab');
    assert.match(doc.querySelector('.lb-me-banner').textContent, /Твоё место: #2/);
    const rows = doc.querySelectorAll('.lb-row');
    assert.equal(rows.length, 2);
    assert.ok(rows[1].classList.contains('is-me'));
    assert.ok(rows[0].textContent.includes('Архимаг <X>'), 'HTML escaped safely in display_name');
    assert.equal(doc.querySelector('#history-body x'), null, 'no raw HTML injection');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});




test('magitech release #66: chain-tip renders inside .status-bar-slot above .board-wrap and never overlaps top-row tiles', async () => {
  const b = await openMagitech({ start: true });
  try {
    const doc = b.dom.window.document;
    const slot = doc.querySelector('.status-bar-slot');
    const statusLine = doc.querySelector('#status-line');
    const tip = doc.querySelector('#chain-tip');
    const boardWrap = doc.querySelector('.board-wrap');
    assert.ok(slot && statusLine && tip && boardWrap, 'status bar slot, status-line, chain-tip and board-wrap all exist');
    assert.equal(tip.parentElement, slot, '#chain-tip must be a child of .status-bar-slot');
    assert.equal(statusLine.parentElement, slot, '#status-line must be a sibling inside .status-bar-slot');
    assert.equal(boardWrap.querySelector('#chain-tip'), null, '#chain-tip must NOT live inside .board-wrap');
    assert.ok(slot.compareDocumentPosition(boardWrap) & b.dom.window.Node.DOCUMENT_POSITION_FOLLOWING, '.status-bar-slot must precede .board-wrap in DOM order');

    // Trigger a live 3-sword + enemy chain selection and verify #chain-tip displays preview inside .status-bar-slot
    const r = b.raid;
    r.state.board[0] = { type: 'sword' };
    r.state.board[1] = { type: 'sword' };
    r.state.board[2] = { type: 'skull', skull: { uid: 999, type: 0, atk: 2, def: 0, hp: 5, maxHp: 5, age: 1 } };
    for (const idx of [0, 1, 2]) r.tryExtendChain(idx);
    assert.ok(tip.classList.contains('show'), '#chain-tip becomes visible during active chain');
    assert.match(tip.textContent, /3 клет|Урон/i, '#chain-tip shows live chain summary');
    assert.equal(tip.parentElement, slot, '#chain-tip remains anchored in .status-bar-slot while active');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech i18n #67: language toggle, persistence, ?lang=en override, and RU/EN round-trip', async () => {
  const assertNoCyrillic = (text, label) => {
    const clean = String(text || '').replace(/Русский/g, '');
    const match = clean.match(/[А-Яа-яЁё][А-Яа-яЁё\s.,:;!?«»—–-]{0,40}/);
    assert.equal(match, null, `Unexpected Cyrillic in ${label}: ${match?.[0]}`);
  };

  // 1. Default boots in RU, clicking #raid-lang-toggle switches to EN and persists
  let b = await openMagitech({ start: false, dismissUpdates: false });
  try {
    const doc = b.dom.window.document;
    assert.equal(doc.documentElement.lang, 'ru');
    assert.equal(b.raid.getLang(), 'ru');
    const toggle = doc.querySelector('#raid-lang-toggle');
    assert.ok(toggle, 'floating language toggle exists');
    assert.equal(toggle.querySelector('.raid-lang-code').textContent.trim(), 'RU');

    // Close initial RU updates modal, then click floating #raid-lang-toggle in Garage
    doc.querySelector('#updates-close').click();
    toggle.click();
    assert.equal(doc.documentElement.lang, 'en');
    assert.equal(b.raid.getLang(), 'en');
    assert.equal(b.dom.window.localStorage.getItem('raid:magitech:lang'), 'en');
    assert.equal(toggle.querySelector('.raid-lang-code').textContent.trim(), 'EN');

    // Re-open updates modal in EN — current & archived release notes must all be in English!
    doc.querySelector('#picker-updates').click();
    assert.match(doc.querySelector('#updates-title').textContent, /What’s New|What's New/);
    assert.match(doc.querySelector('#updates-history').textContent, /RAID now speaks English/);
    assertNoCyrillic(doc.querySelector('#updates-modal').textContent, 'updates modal in EN');
    doc.querySelector('#updates-close').click();

    // Check Garage + topbar + settings panel + segmented language buttons
    assert.equal(doc.querySelector('#picker-lang-fieldset [data-raid-lang="en"]').getAttribute('aria-pressed'), 'true');
    assert.equal(doc.querySelector('#picker-lang-fieldset [data-raid-lang="ru"]').getAttribute('aria-pressed'), 'false');
    assertNoCyrillic(doc.querySelector('#class-picker-main').textContent, 'garage main in EN');
    assertNoCyrillic(doc.querySelector('.garage-topbar').textContent, 'garage topbar in EN');
    assertNoCyrillic(doc.querySelector('#picker-visual-panel').textContent, 'garage settings panel in EN');

    // Open a mech detail card (Adventurer) + Pilot & Mech tabs, and locked mech Unlock tab
    doc.querySelector('.picker-card-btn[data-class-id="adventurer"]').click();
    assertNoCyrillic(doc.querySelector('.mech-detail-popover').textContent, 'mech detail home in EN');
    doc.querySelector('.mech-detail-topic.pilot').click();
    assertNoCyrillic(doc.querySelector('.mech-detail-popover').textContent, 'mech detail pilot tab in EN');
    doc.querySelector('.mech-detail-back').click();
    doc.querySelector('.mech-detail-topic.mech').click();
    assertNoCyrillic(doc.querySelector('.mech-detail-popover').textContent, 'mech detail mech tab in EN');
    // Open class editor from mech tab
    doc.querySelector('.class-config-btn[data-class-id="adventurer"]').click();
    assert.equal(doc.querySelector('#class-editor').hidden, false);
    assertNoCyrillic(doc.querySelector('#class-editor').textContent, 'class editor in EN');
    doc.querySelector('#class-editor-back').click();

    // Locked mech unlock tab
    doc.querySelector('.picker-card-btn[data-class-id="barbarian"]').click();
    doc.querySelector('.mech-unlock-button').click();
    assertNoCyrillic(doc.querySelector('.mech-detail-popover').textContent, 'locked mech unlock tab in EN');
    doc.querySelector('.mech-detail-back').click();
    doc.querySelector('.mech-detail-popover').click(); // close backdrop

    // Open Records / Stats / Achievements modal across all 4 tabs — all 77 achievements must be in English
    doc.querySelector('#picker-history').click();
    for (const sec of ['records', 'leaderboard', 'classes', 'achievements']) {
      doc.querySelector(`[data-history-section="${sec}"]`).click();
      assertNoCyrillic(doc.querySelector('#history-modal').textContent, `history modal (${sec}) in EN`);
    }
    assert.equal(doc.querySelectorAll('.achievement-record').length, 77, 'all 77 achievements rendered in EN');
    doc.querySelector('#history-close').click();

    // Open Beginner Guide across all 3 scenes
    doc.querySelector('#picker-guide').click();
    for (let s = 0; s < 3; s++) {
      assertNoCyrillic(doc.querySelector('#beginner-guide').textContent, `beginner guide scene ${s} in EN`);
      if (s < 2) doc.querySelector('#guide-next').click();
    }
    doc.querySelector('#guide-close').click();

    // Region screen
    doc.querySelector('.picker-card-btn[data-class-id="adventurer"]').click();
    doc.querySelector('.mech-go-button').click();
    assertNoCyrillic(doc.querySelector('#raid-region-screen').textContent, 'region screen in EN');

    // Switch back to Russian via segmented button and verify clean restoration
    doc.querySelector('#picker-lang-fieldset [data-raid-lang="ru"]').click();
    assert.equal(doc.documentElement.lang, 'ru');
    assert.equal(b.dom.window.localStorage.getItem('raid:magitech:lang'), 'ru');
    assert.match(doc.querySelector('#region-back-button').textContent, /Назад/);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }

  // 2. Reload with persisted EN boots directly into English without needing a click
  const b2 = await openMagitech({ start: false, saved: { 'raid:magitech:lang': 'en' } });
  try {
    const doc = b2.dom.window.document;
    assert.equal(doc.documentElement.lang, 'en');
    assert.equal(b2.raid.getLang(), 'en');
    assert.equal(doc.querySelector('#raid-lang-toggle .raid-lang-code').textContent.trim(), 'EN');
    assertNoCyrillic(doc.querySelector('#class-picker-main').textContent, 'persisted EN boot garage');
    assert.deepEqual(b2.errors, []);
  } finally { b2.dom.window.close(); }

  // 3. ?lang=en URL parameter forces English on fresh profile
  const b3 = await openMagitech({ start: false, url: 'https://example.test/lunapark-raid-magitech.html?lang=en' });
  try {
    assert.equal(b3.dom.window.document.documentElement.lang, 'en');
    assert.equal(b3.raid.getLang(), 'en');
    assert.deepEqual(b3.errors, []);
  } finally { b3.dom.window.close(); }
});

test('magitech i18n #67: mid-run language switch preserves game state and translates HUD, chain-tip and all combat modals with zero Cyrillic', async () => {
  const assertNoCyrillic = (text, label) => {
    const clean = String(text || '').replace(/Русский/g, '');
    const match = clean.match(/[А-Яа-яЁё][А-Яа-яЁё\s.,:;!?«»—–-]{0,40}/);
    assert.equal(match, null, `Unexpected Cyrillic in ${label}: ${match?.[0]}`);
  };

  const b = await openMagitech({ start: true });
  try {
    const doc = b.dom.window.document;
    const r = b.raid;
    // Snapshot state invariants before switching language mid-run
    const snapBefore = {
      turn: r.state.turn,
      hp: r.state.hero.hp,
      armor: r.state.hero.armor,
      gold: r.state.hero.gold,
      boardLen: r.state.board.length,
      rng: r.state.rngSeeds ? [...r.state.rngSeeds] : null,
    };

    // Switch to EN mid-run via combat settings segmented button
    doc.querySelector('#settings-btn').click();
    doc.querySelector('#combat-lang-fieldset [data-raid-lang="en"]').click();
    assert.equal(r.getLang(), 'en');
    assertNoCyrillic(doc.querySelector('#game-settings').textContent, 'combat settings popover in EN');
    doc.querySelector('#settings-close').click();

    // State must be 100% untouched
    assert.equal(r.state.turn, snapBefore.turn);
    assert.equal(r.state.hero.hp, snapBefore.hp);
    assert.equal(r.state.hero.armor, snapBefore.armor);
    assert.equal(r.state.hero.gold, snapBefore.gold);
    assert.equal(r.state.board.length, snapBefore.boardLen);
    if (snapBefore.rng) assert.deepEqual([...r.state.rngSeeds], snapBefore.rng);

    // HUD, status bar, skills row, chain-tip
    assertNoCyrillic(doc.querySelector('.hud').textContent, 'HUD in EN');
    assertNoCyrillic(doc.querySelector('#status-line').textContent, 'status line in EN');
    assertNoCyrillic(doc.querySelector('#skills').textContent, 'skills row in EN');

    // Live chain preview in EN
    r.state.board[0] = { type: 'sword' };
    r.state.board[1] = { type: 'sword' };
    r.state.board[2] = { type: 'skull', skull: { uid: 999, type: 0, atk: 2, def: 0, hp: 5, maxHp: 5, age: 1 } };
    for (const idx of [0, 1, 2]) r.tryExtendChain(idx);
    assert.match(doc.querySelector('#chain-tip').textContent, /Damage/i);
    assertNoCyrillic(doc.querySelector('#chain-tip').textContent, 'chain-tip in EN');
    r.clearChain();

    // Help modal and Pause menu (combat cheatsheet already audited in #game-settings above)
    doc.querySelector('#menu-btn').click();
    assertNoCyrillic(doc.querySelector('#menu-modal').textContent, 'pause menu in EN');
    doc.querySelector('#menu-help').click();
    assertNoCyrillic(doc.querySelector('#help-modal').textContent, 'help modal in EN');
    doc.querySelector('#help-close').click();

    // Give the hero Russian-named shop-bought items (as in a resumed RU save) before checking Gear, Shop & Upgrade in EN
    r.state.equipment[0].name = 'Стальной клинок «Сумрак»';
    r.state.equipment[0].displayPrefix = 20;
    r.state.equipment[0].suffixIndex = 0;
    r.state.equipment[3].name = 'Круглый щит «Искра»';
    r.state.equipment[3].displayPrefix = 2;
    r.state.equipment[3].suffixIndex = 1;
    r.state.equipment[4].name = 'Талисман героя «Искра»';
    r.state.equipment[4].displayPrefix = 4;
    r.state.equipment[4].suffixIndex = 4;

    // Stats modal via real #stats-btn click (both Parameters and Gear tabs — including RU-saved items & starter items!)
    r.state.classConfig = { ...r.state.classConfig, perks: ['Unexpected'], flaws: ['Confused'] };
    doc.querySelector('#stats-btn').click();
    assertNoCyrillic(doc.querySelector('#modal').textContent, 'stats modal (parameters) in EN');
    const traitDetailsTrigger = doc.querySelector('#modal .stats-pane[data-stats-pane="params"] [data-stats-info="traits"]');
    assert.ok(traitDetailsTrigger);
    traitDetailsTrigger.click();
    assertNoCyrillic(doc.querySelector('#stats-info-modal').textContent, 'trait details popup in EN');
    doc.querySelector('#stats-info-modal .stats-info-close').click();
    const gearTab = doc.querySelector('#modal .stats-tab[data-stats-tab="gear"]');
    assert.ok(gearTab, 'gear tab exists');
    gearTab.click();
    const gearText = doc.querySelector('#modal').textContent;
    assert.match(gearText, /Steel Blade "Dusk"/);
    assert.match(gearText, /Round Shield "Spark"/);
    assert.match(gearText, /Hero Talisman "Spark"/);
    assert.match(gearText, /Starter Helmet/);
    assertNoCyrillic(gearText, 'stats modal (gear) in EN');
    doc.querySelector('#modal .btn').click();

    // Trophy info modal via real #hud-trophy click
    doc.querySelector('#hud-trophy').click();
    assertNoCyrillic(doc.querySelector('#modal').textContent, 'trophy-info modal in EN');
    doc.querySelector('#modal .btn').click();

    // Level-Up modal via real XP threshold
    r.state.hero.xp = r.state.hero.xpNext;
    r.checkLevelUp();
    assert.match(doc.querySelector('#modal-title').textContent, /LEVEL UP/i);
    assertNoCyrillic(doc.querySelector('#modal').textContent, 'level modal in EN');
    doc.querySelectorAll('#modal .lv-card')[0].click();
    doc.querySelectorAll('#modal .lv-card')[1].click();
    doc.querySelector('#modal .lv-confirm').click();

    // Shop modal via real gold threshold (with RU-saved worn gear)
    r.state.hero.gold = 100;
    r.checkGoldBox();
    assert.match(doc.querySelector('#modal-title').textContent, /SHOP/i);
    assertNoCyrillic(doc.querySelector('#modal').textContent, 'shop modal in EN');
    doc.querySelector('#modal .shop-item').click();

    // Upgrade modal via real upgrade bar threshold — verify RU-saved gear names translate cleanly AND live RU↔EN switch re-renders modal in place
    r.state.upgradeBar = 100;
    r.checkUpgradeBar();
    assert.match(doc.querySelector('#modal-title').textContent, /UPGRADE/i);
    assertNoCyrillic(doc.querySelector('#modal').textContent, 'upgrade modal in EN');
    const seedsDuringUpgrade = [...r.state.rngSeeds];
    r.setLanguage('ru');
    assert.match(doc.querySelector('#modal-title').textContent, /УЛУЧШЕНИЕ/);
    assert.match(doc.querySelector('#modal').textContent, /«Сумрак»|«Искра»/);
    r.setLanguage('en');
    assert.match(doc.querySelector('#modal-title').textContent, /UPGRADE/i);
    assertNoCyrillic(doc.querySelector('#modal').textContent, 'upgrade modal after live RU->EN switch');
    assert.deepEqual([...r.state.rngSeeds], seedsDuringUpgrade, 'live modal language switch never consumes RNG');
    doc.querySelector('#modal .lv-card').click();

    // Switch back to RU mid-run and confirm starter/worn HUD & modals cleanly revert
    r.setLanguage('ru');
    assert.equal(doc.documentElement.lang, 'ru');
    assert.match(doc.querySelector('#status-line').textContent, /Ход/);
    doc.querySelector('#stats-btn').click();
    assert.match(doc.querySelector('#modal-title').textContent, /СВОЙСТВА/);
    doc.querySelector('#modal .btn').click();
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech cloud active runs: exit flush (keepalive), cross-device resume, and finished tombstone cleanup', async () => {
  const cloudState = { active_runs: {} };
  const fetchLog = [];
  const makeCloudSetup = (deviceLabel) => (w) => {
    w.Telegram = {
      WebApp: {
        initData: 'user=%7B%22id%22%3A88042%2C%22first_name%22%3A%22Pilot%22%7D&auth_date=1700000000&hash=ok',
        initDataUnsafe: { user: { id: 88042, first_name: 'Pilot' } },
      },
    };
    w.fetch = async (url, init = {}) => {
      const body = init.body ? JSON.parse(init.body) : null;
      fetchLog.push({ device: deviceLabel, url, keepalive: !!init.keepalive, body });
      if (String(url).endsWith('/api/raid/profile/sync')) {
        const inc = body?.active_runs || {};
        for (const [mode, slot] of Object.entries(inc)) {
          const prev = cloudState.active_runs[mode];
          if (!prev) cloudState.active_runs[mode] = slot;
          else if (prev.history_id === slot.history_id) {
            if (slot.status === 'finished' || (prev.status !== 'finished' && (slot.turn > prev.turn || (slot.turn === prev.turn && slot.saved_at >= prev.saved_at)))) {
              cloudState.active_runs[mode] = slot;
            }
          } else if (slot.saved_at >= prev.saved_at) {
            cloudState.active_runs[mode] = slot;
          }
        }
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              ok: true,
              profile: {
                class_levels: { adventurer: 1 },
                achievements_progress: {},
                classes_stats: {},
                class_configs: {},
                trophy_remaining: 0,
                active_runs: cloudState.active_runs,
              },
            };
          },
        };
      }
      return { ok: false, status: 404, async json() { return { ok: false }; } };
    };
  };

  // 1. Device A (Telegram): start a Classic run, advance to turn 7, trigger pagehide -> keepalive sync uploads active run
  const devA = await openMagitech({
    url: 'https://raid.test/?telegram=1&api=https://cloud.example',
    setup: makeCloudSetup('tg'),
  });
  let runHistoryId = '';
  try {
    devA.raid.state.turn = 7;
    devA.raid.saveRun();
    runHistoryId = devA.raid.state.historyId;
    devA.dom.window.dispatchEvent(new devA.dom.window.Event('pagehide'));
    await until(() => cloudState.active_runs.classic?.turn === 7);
    const keepaliveCall = fetchLog.find(c => c.device === 'tg' && c.keepalive && c.body?.active_runs?.classic?.turn === 7);
    assert.ok(keepaliveCall, 'pagehide flushes active run with keepalive: true');
    assert.equal(cloudState.active_runs.classic.status, 'active');
    assert.equal(cloudState.active_runs.classic.history_id, runHistoryId);
  } finally { devA.dom.window.close(); }

  // 2. Device B (AyuGram): boots with empty localStorage, syncs cloud profile -> adopts Classic turn 7 and resumes it!
  const devB = await openMagitech({
    start: false,
    url: 'https://raid.test/?telegram=1&api=https://cloud.example',
    setup: makeCloudSetup('ayugram'),
  });
  try {
    await devB.raid.syncCloudProfileNow();
    const docB = devB.dom.window.document;
    const resumeBtn = docB.querySelector('#picker-resume');
    assert.ok(resumeBtn && !resumeBtn.hidden, 'Device B shows Continue button pulled from cloud');
    assert.match(resumeBtn.textContent, /7/);
    resumeBtn.click();
    assert.equal(devB.raid.state.turn, 7, 'Device B resumed exact turn 7 from Device A');
    assert.equal(devB.raid.state.historyId, runHistoryId);

    // 3. Simulate the run finishing on Device B -> cloud receives finished tombstone
    cloudState.active_runs.classic = {
      status: 'finished',
      saved_at: Date.now() + 10_000,
      history_id: runHistoryId,
      turn: 9,
      raw: '',
    };
  } finally { devB.dom.window.close(); }

  // 4. Device A re-opens in garage with its old turn-7 save -> cloud tombstone clears the stale active save!
  const staleKey = magitechAccountKey(88042, 'raid:activeRun');
  const devA2 = await openMagitech({
    start: false,
    url: 'https://raid.test/?telegram=1&api=https://cloud.example',
    saved: { [staleKey]: fetchLog.find(c => c.body?.active_runs?.classic?.raw)?.body.active_runs.classic.raw },
    setup: makeCloudSetup('tg-reopen'),
  });
  try {
    await devA2.raid.syncCloudProfileNow();
    assert.equal(devA2.dom.window.localStorage.getItem(staleKey), null, 'finished tombstone cleared stale local active save');
    assert.equal(devA2.raid.savedRunInfo('classic'), null);
    assert.deepEqual(devA2.errors, []);
  } finally { devA2.dom.window.close(); }
});

test('magitech #69: mortal-enemy modal warns Mage/Tactician about Unstable no-swords teleport in RU & EN', async () => {
  // 1. Mage (pilot Changeling / Тактик) in RU
  const bMage = await openMagitech({ start: true });
  try {
    const doc = bMage.dom.window.document, r = bMage.raid;
    r.state.classId = 'mage';
    r.state.classConfig = { race: 'Changeling', perks: [], flaws: [] };
    const unstable = r.makeSkull(false, true, 19);
    r.showSkullModal(unstable);
    const bodyText = doc.querySelector('#modal-body').textContent;
    const nemLine = doc.querySelector('#modal-body .skull-feat-line.is-nemesis');
    assert.ok(nemLine, 'Unstable modal highlights nemesis line for Mage / Tactician');
    assert.match(nemLine.textContent, /Тактик/);
    assert.match(nemLine.textContent, /БЕЗ МЕЧЕЙ/);
    assert.doesNotMatch(bodyText, /в новой комнате нет врагов/, 'false "no enemies" promise must not appear for Tactician');
    doc.querySelector('#modal-body .btn').click();

    // 2. Same Mage + Unstable in EN
    r.setLanguage('en');
    r.showSkullModal(unstable);
    const bodyEn = doc.querySelector('#modal-body').textContent;
    const nemEn = doc.querySelector('#modal-body .skull-feat-line.is-nemesis');
    assert.ok(nemEn, 'EN Unstable modal highlights nemesis line for Mage / Tactician');
    assert.match(nemEn.textContent, /NO SWORDS/);
    assert.doesNotMatch(bodyEn, /new room has no enemies/i, 'false EN "no enemies" promise must not appear for Tactician');
    doc.querySelector('#modal-body .btn').click();

    // 3. Adventurer (pilot Human) still sees normal Unstable description without nemesis banner
    r.setLanguage('ru');
    r.state.classId = 'adventurer';
    r.state.classConfig = { race: 'Human', perks: [], flaws: [] };
    r.showSkullModal(unstable);
    assert.equal(doc.querySelector('#modal-body .skull-feat-line.is-nemesis'), null, 'non-Tactician has no nemesis banner on Unstable');
    assert.match(doc.querySelector('#modal-body').textContent, /в новой комнате нет врагов/);
    doc.querySelector('#modal-body .btn').click();

    assert.deepEqual(bMage.errors, []);
  } finally { bMage.dom.window.close(); }
});

for (const legacyTarget of [false, true]) test(`magitech Android bridge: guest mode, Telegram deep-link login with auto-merge, Web-OTA banner, Back and logout (${legacyTarget ? 'legacy' : 'monthly'} target)`, async () => {
  let storedToken = '';
  let storedUserJson = '';
  let openedUrl = '';
  let otaApplied = 0;
  const haptics = [];
  const fetchCalls = [];
  let pollApproved = false;

  const b = await openMagitech({
    start: false,
    url: 'https://appassets.androidplatform.net/lunapark-raid-magitech.html?android=1&api=https://cloud.example',
    saved: {
      [magitechKey('raid:hangar_picnic:v1')]: JSON.stringify({ version: 1, years: { 2027: { stage: 'active', items: ['pic_fire_coal_bucket'] } } }),
      [magitechAccountKey(777, 'raid:hangar_picnic:v1')]: JSON.stringify({ version: 1, years: { 2027: { stage: 'active', items: ['pic_air_smoke_cap'] } } }),
      'raid:magitech:classLevels': JSON.stringify({ mage: 3 }),
      [magitechKey('raid:cosmetics:v1')]: JSON.stringify({
        unlocked: ['ribbon_frost'], equipped: {}, stamps: { ribbon_frost: 2027 },
        souvenirs: {
          '2027-winter': { id: 'ribbon_frost', chosenAt: Date.parse('2027-02-27T10:00:00Z') },
          '2028-winter': { id: 'ribbon_frost', chosenAt: Date.parse('2028-02-20T10:00:00Z') }, // invalid, before the week
        },
      }),
      [magitechAccountKey(777, 'raid:cosmetics:v1')]: JSON.stringify({
        unlocked: ['frame_polaris', 'ribbon_frost'], equipped: {}, stamps: { frame_polaris: 2027, ribbon_frost: 2028 },
        souvenirs: {
          '2027-winter': { id: 'frame_polaris', chosenAt: Date.parse('2027-03-02T10:00:00Z') },
          '2028-winter': { id: 'frame_polaris', chosenAt: Date.parse('2028-03-02T10:00:00Z') },
        },
      }),
      [magitechKey('raid:advent:v2')]: JSON.stringify({ events: {
        '2027-02': { days: { '2': { bestScore: 900, bestTurn: 60, completed: true, claimed: true, claimedAt: 200 } } },
        '2027-01': { days: { '3': { bestScore: 100, bestTurn: 20 } } },
        '2027-03': { days: { '1': { bestTurn: 50, completed: true, claimed: true, claimedAt: Date.parse('2027-03-01T12:00:00Z') } } },
        '2027-08': { days: { '1': { bestTurn: 50, completed: true, claimed: true, claimedAt: Date.parse('2027-08-01T12:00:00Z') } } },
        '2028-03': { days: { '1': { bestTurn: 50, completed: true, claimed: true, claimedAt: 1,
          rewardIds: ['badge_first_drop'], rewardClaimedAt: { badge_first_drop: 1 } } } },
      }, dailyBest: {} }),
      [magitechKey('raid:adventStampsBackup:v1')]: JSON.stringify({ badge_advent_2027: 2028 }),
      [magitechKey('raid:adventSouvenirsBackup:v2')]: JSON.stringify({
        '2027-summer': { id: 'title_horizon_watcher', chosenAt: Date.parse('2027-08-30T12:00:00Z') },
      }),
      [magitechAccountKey(777, 'raid:adventSouvenirsBackup:v2')]: JSON.stringify({
        '2027-summer': { id: 'frame_thunder_horizon', chosenAt: Date.parse('2027-08-29T12:00:00Z') },
      }),
      [magitechKey('raid:adventSouvenirsBackup:v1')]: JSON.stringify({
        '2027-spring': { id: 'title_first_thaw', chosenAt: Date.parse('2027-05-30T12:00:00Z') },
      }),
      [magitechAccountKey(777, 'raid:adventSouvenirsBackup:v1')]: JSON.stringify({
        // Earlier but unowned: it must not displace the guest's earned choice.
        '2027-spring': { id: 'frame_may_bloom', chosenAt: Date.parse('2027-05-29T12:00:00Z') },
      }),
      [magitechAccountKey(777, legacyTarget ? 'raid:advent:v1' : 'raid:advent:v2')]: JSON.stringify(legacyTarget
        ? { days: { '3': { bestScore: 300, bestTurn: 50, completed: true } }, dailyBest: { '2027-01-03': { score: 300, turn: 50 } } }
        : { events: {
          '2027-02': { days: { '2': { bestScore: 200, bestTurn: 20, completed: false, claimed: false } } },
          '2027-01': { days: { '3': { bestScore: 300, bestTurn: 50, completed: true } } },
          '2028-03': { days: { '1': { bestTurn: 50, completed: true, claimed: true,
            claimedAt: Date.parse('2028-03-01T12:00:00Z'), rewardIds: ['title_bridge_builder'],
            rewardClaimedAt: { title_bridge_builder: Date.parse('2028-03-01T12:00:00Z'),
              badge_first_drop: Date.parse('2028-03-01T12:00:00Z') } } } },
        }, dailyBest: {} }),
    },
    setup: win => {
      win.RaidAndroid = {
        getAuthToken: () => storedToken,
        getUserJson: () => storedUserJson,
        getDeviceLabel: () => 'Pixel 8 · Android 14',
        getOtaStatusJson: () => '',
        setAuthSession: (tok, userJson) => { storedToken = tok; storedUserJson = userJson; },
        clearAuthSession: () => { storedToken = ''; storedUserJson = ''; },
        openExternalUrl: url => { openedUrl = url; },
        applyOtaUpdate: () => { otaApplied += 1; },
        haptic: kind => { haptics.push(kind); },
        exitApp: () => {},
      };
      win.fetch = async (url, init = {}) => {
        const path = new URL(url).pathname;
        const isForm = typeof win.FormData === 'function' && init.body instanceof win.FormData;
        const body = !init.body ? null : (isForm ? Object.fromEntries(init.body.entries()) : JSON.parse(init.body));
        fetchCalls.push({ path, method: init.method || 'GET', auth: init.headers?.Authorization || '', body, isForm });
        if (path === '/api/raid/auth/start') {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              ok: true,
              nonce: 'nonce_test_1234567890abcdef',
              poll_secret: 'secret_test_1234567890abcdef',
              expires_in: 600,
              bot_url: 'https://t.me/ExpertRaidBot?start=raid_apk_nonce_test_1234567890abcdef',
            }),
          };
        }
        if (path === '/api/raid/auth/poll') {
          return {
            ok: true,
            status: 200,
            json: async () => pollApproved
              ? {
                ok: true,
                status: 'approved',
                token: 'raid_app_test_token_1234567890abcdefghij',
                user: { tg_id: 777, display_name: 'Андроид Герой', username: 'android_hero' },
              }
              : { ok: true, status: 'pending' },
          };
        }
        if (path === '/api/raid/guest/register') {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              ok: true,
              token: 'raid_app_guest_token_1234567890abcdef',
              expires_in: 31536000,
              user: { tg_id: -4242424242, display_name: 'Пилот #4242', username: '', is_guest: true },
            }),
          };
        }
        if (path === '/api/raid/guest/merge') {
          return { ok: true, status: 200, json: async () => ({ ok: true, merged_runs: 1, merged_daily: 0 }) };
        }
        if (path === '/api/raid/profile/name') {
          return { ok: true, status: 200, json: async () => ({ ok: true, display_name: String(body?.display_name || '').trim() }) };
        }
        if (path === '/api/raid/profile/reset') {
          return { ok: true, status: 200, json: async () => ({ ok: true, deleted: true, was_guest: !init.headers?.Authorization?.includes('test_token') }) };
        }
        if (path === '/api/raid/profile/sync') {
          const isTg = (init.headers?.Authorization || '').includes('raid_app_test_token');
          return {
            ok: true,
            status: 200,
            json: async () => ({
              ok: true,
              profile: isTg
                ? {
                  class_levels: { mage: Math.max(3, body?.class_levels?.mage || 0), paladin: 5 },
                  achievements_progress: { '1': 100 },
                }
                : {
                  class_levels: { mage: body?.class_levels?.mage || 3 },
                },
              backfill_imported: 0,
            }),
          };
        }
        if (path === '/api/raid/leaderboard') {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              ok: true,
              category: 1,
              total_players: 1,
              entries: [{ rank: 1, display_name: 'Стальной Кот', class_id: 'mage', score: 9000, turn: 150, difficulty: 1, won: false, is_me: true }],
              me: { rank: 1, display_name: 'Стальной Кот', class_id: 'mage', score: 9000, turn: 150, difficulty: 1, won: false, is_me: true },
            }),
          };
        }
        if (path === '/api/raid/auth/logout') {
          return { ok: true, status: 200, json: async () => ({ ok: true, revoked: true }) };
        }
        if (path === '/api/raid/feedback') {
          return { ok: true, status: 200, json: async () => ({ ok: true, feedback_id: 42 }) };
        }
        return { ok: false, status: 404, json: async () => ({ ok: false, error: 'not_found' }) };
      };
    },
  });
  try {
    const win = b.dom.window, doc = win.document, r = b.raid;

    // 1. Guest mode auto-registers anonymous leaderboard profile without any nagging modal
    await r.ensureGuestLeaderboardSession();
    const box = doc.querySelector('#picker-android-account');
    assert.equal(box.hidden, false, 'Android account box is visible in Android APK');
    assert.match(doc.querySelector('#android-account-status').textContent, /Гостевой режим/);
    assert.match(doc.querySelector('#android-account-status').textContent, /Пилот #4242/);
    assert.equal(doc.querySelector('#android-login-btn').hidden, false);
    assert.equal(doc.querySelector('#android-logout-btn').hidden, true);
    assert.equal(doc.querySelector('#callsign-modal').hidden, true, 'no automatic callsign popup');
    assert.equal(r.classLevelOf('mage'), 3, 'guest local mage level loaded');

    // 1b. Cloud saves (?) help popup opens via button and closes via Android Back
    assert.equal(doc.querySelector('#android-cloud-help').hidden, true);
    doc.querySelector('#android-cloud-help-btn').click();
    assert.equal(doc.querySelector('#android-cloud-help').hidden, false);
    assert.match(doc.querySelector('#android-cloud-help-body').textContent, /Telegram/);
    assert.equal(win.__RAID_ANDROID_BACK__(), true, 'Android Back closes cloud help popup');
    assert.equal(doc.querySelector('#android-cloud-help').hidden, true);

    // 1c. Changing callsign via button updates guest profile & leaderboard header
    doc.querySelector('#picker-callsign-btn').click();
    assert.equal(doc.querySelector('#callsign-modal').hidden, false);
    doc.querySelector('#callsign-input').value = 'Стальной Кот';
    const nameRes = await r.submitCallsignChange();
    assert.equal(nameRes.ok, true);
    assert.equal(doc.querySelector('#callsign-modal').hidden, true);
    assert.equal(r.getCurrentPilotName(), 'Стальной Кот');
    assert.match(doc.querySelector('#android-account-status').textContent, /Стальной Кот/);

    // Simulate an older build writing the guest profile after a spring choice:
    // it drops the unknown item and choice, but cannot see the separate backup.
    const oldGuest = JSON.parse(win.localStorage.getItem(magitechKey('raid:cosmetics:v1')));
    oldGuest.unlocked = oldGuest.unlocked.filter(id => !['title_first_thaw', 'title_horizon_watcher', 'badge_advent_2027'].includes(id));
    delete oldGuest.stamps;
    delete oldGuest.souvenirs['2027-spring'];
    delete oldGuest.souvenirs['2027-summer'];
    win.localStorage.setItem(magitechKey('raid:cosmetics:v1'), JSON.stringify(oldGuest));

    // 2. Start Telegram login -> opens bot deep-link -> approve -> merges guest & syncs tg:777
    await r.startAndroidTelegramLogin();
    assert.equal(openedUrl, 'https://t.me/ExpertRaidBot?start=raid_apk_nonce_test_1234567890abcdef');
    pollApproved = true;
    await r.pollAndroidLoginOnce();

    assert.equal(storedToken, 'raid_app_test_token_1234567890abcdefghij');
    const mergeCall = fetchCalls.find(c => c.path === '/api/raid/guest/merge');
    assert.ok(mergeCall, 'guest runs merged into Telegram account on connect');
    assert.equal(mergeCall.body.guest_token, 'raid_app_guest_token_1234567890abcdef');
    const syncCall = fetchCalls.find(c => c.path === '/api/raid/profile/sync' && c.auth === 'Bearer raid_app_test_token_1234567890abcdefghij');
    assert.ok(syncCall, 'auto-sync triggered after Android Telegram login');
    assert.deepEqual(syncCall.body.picnic.years[2027].items, ['pic_air_smoke_cap', 'pic_fire_coal_bucket']);
    assert.equal(syncCall.body.class_levels.mage, 3, 'guest mage level merged and uploaded to Telegram cloud');
    assert.equal(syncCall.body.cosmetics.souvenirs['2027-winter'].id, 'ribbon_frost', 'guest and account choices converge on the earlier pick');
    assert.equal(syncCall.body.cosmetics.souvenirs['2028-winter'].id, 'frame_polaris', 'invalid guest data cannot displace a valid account choice');
    assert.equal(syncCall.body.cosmetics.souvenirs['2027-spring'].id, 'title_first_thaw', 'guest keepsake survives an older build and account linking');
    assert.ok(syncCall.body.cosmetics.unlocked.includes('title_first_thaw'), 'the claimed item is recovered before cloud sync');
    assert.ok(syncCall.body.cosmetics.unlocked.includes('title_horizon_watcher'));
    assert.equal(syncCall.body.cosmetics.souvenirs['2027-summer'].id, 'title_horizon_watcher', 'owned guest v2 backup beats an earlier unowned account choice');
    assert.ok(syncCall.body.cosmetics.unlocked.includes('badge_advent_2027'), 'downgraded guest annual badge survives account linking');
    assert.equal(syncCall.body.cosmetics.stamps.badge_advent_2027, 2028, 'an explicitly recorded stamp survives linking');
    assert.equal(syncCall.body.cosmetics.stamps.badge_first_drop, undefined, 'an undated guest reward cannot borrow the account claim date');
    if (!legacyTarget) {
      const receipt = syncCall.body.advent.events['2028-03'].days['1'];
      assert.equal(receipt.claimedAt, Date.parse('2028-03-01T12:00:00Z'));
      assert.equal(receipt.rewardClaimedAt.title_bridge_builder, Date.parse('2028-03-01T12:00:00Z'));
      assert.equal(receipt.rewardClaimedAt.badge_first_drop, undefined);
      assert.equal(syncCall.body.cosmetics.stamps.title_bridge_builder, 2028);
    }
    assert.equal(syncCall.body.cosmetics.stamps.ribbon_frost, 2027, 'the earliest guest/account stamp wins');
    assert.equal(syncCall.body.cosmetics.stamps.frame_polaris, 2027);
    assert.equal(syncCall.body.advent.events['2027-08'].days['1'].claimed, true);
    assert.equal(syncCall.body.advent.events['2027-02'].days['2'].claimed, true, 'guest monthly progress survives an existing account');
    assert.equal(syncCall.body.advent.events['2027-02'].days['2'].bestScore, 900);
    assert.equal(syncCall.body.advent.events['2027-01'].days['3'].bestScore, 300, 'existing monthly progress survives too');
    assert.equal(r.classLevelOf('mage'), 3, 'guest mage level preserved locally in tg:777');
    assert.equal(r.classLevelOf('paladin'), 5, 'cloud paladin level merged down into tg:777');
    assert.match(doc.querySelector('#android-account-status').textContent, /Андроид Герой/);
    assert.equal(doc.querySelector('#android-logout-btn').hidden, false);

    // 3. Web-OTA ready banner appears in garage and invokes applyOtaUpdate()
    win.__RAID_ANDROID_OTA_READY__(JSON.stringify({ ready: true, build: 'deadbeef1234' }));
    const otaBanner = doc.querySelector('#android-ota-banner');
    assert.equal(otaBanner.hidden, false);
    assert.match(otaBanner.textContent, /deadbeef1234/);
    doc.querySelector('#android-ota-apply-btn').click();
    assert.equal(otaApplied, 1);

    // 4. Android Back button closes open settings panel first, then returns false at garage root
    const vis = doc.querySelector('#picker-visual');
    vis.open = true;
    assert.equal(win.__RAID_ANDROID_BACK__(), true);
    assert.equal(vis.open, false);
    assert.equal(win.__RAID_ANDROID_BACK__(), false, 'root garage returns false so Android exits/minimizes');

    // 5. Logout revokes Telegram Bearer token on server and switches back to guest (with auto leaderboard)
    await r.logoutAndroidTelegram();
    assert.equal(storedToken, '');
    assert.ok(fetchCalls.some(c => c.path === '/api/raid/auth/logout' && c.auth === 'Bearer raid_app_test_token_1234567890abcdefghij'));
    assert.match(doc.querySelector('#android-account-status').textContent, /гостевой режим/i);

    // 6. Guest without Telegram can submit in-app feedback with screenshot attachment (and Android Back closes modal)
    r.openFeedbackModal();
    assert.equal(doc.querySelector('#feedback-modal').hidden, false);
    assert.equal(doc.querySelector('#feedback-contact').hidden, false, 'guest sees optional contact field');
    const badAttach = r.setFeedbackAttachmentFile(new win.File(['bad'], 'evil.exe', { type: 'application/octet-stream' }));
    assert.equal(badAttach.ok, false, 'unsupported file types are rejected client-side');
    const okAttach = r.setFeedbackAttachmentFile(new win.File(['pngdata'], 'bug.png', { type: 'image/png' }));
    assert.equal(okAttach.ok, true);
    assert.equal(doc.querySelector('#feedback-file-chip').hidden, false);
    assert.match(doc.querySelector('#feedback-file-name').textContent, /bug\.png/);
    doc.querySelector('#feedback-text').value = 'Отличная игра, работает оффлайн без проблем!';
    doc.querySelector('#feedback-contact').value = '4pda:guest_test';
    const fbRes = await r.submitInAppFeedback();
    assert.equal(fbRes.ok, true);
    const fbCall = fetchCalls.find(c => c.path === '/api/raid/feedback');
    assert.ok(fbCall);
    assert.ok(!fbCall.auth.includes('raid_app_test_token'), 'guest feedback requires no Telegram auth');
    assert.equal(fbCall.isForm, true, 'attached screenshot is submitted as multipart FormData');
    assert.equal(fbCall.body.contact, '4pda:guest_test');
    assert.equal(doc.querySelector('#feedback-file-chip').hidden, true, 'attachment chip clears after send');
    assert.equal(win.__RAID_ANDROID_BACK__(), true, 'Android Back closes feedback modal');
    assert.equal(doc.querySelector('#feedback-modal').hidden, true);

    // 6b. Delete Profile resets local progress + calls /api/raid/profile/reset so player starts fresh
    assert.equal(r.classLevelOf('mage'), 3, 'guest mage is still level 3 before profile reset');
    doc.querySelector('#picker-reset-profile-btn').click();
    assert.equal(doc.querySelector('#reset-profile-modal').hidden, false);
    const resetRes = await r.confirmResetProfile();
    assert.equal(resetRes.ok, true);
    assert.equal(doc.querySelector('#reset-profile-modal').hidden, true);
    assert.ok(fetchCalls.some(c => c.path === '/api/raid/profile/reset' && c.body?.confirm === true), 'server profile reset requested');
    assert.equal(r.classLevelOf('mage'), 0, 'mage locked again after profile reset');
    assert.equal(r.classLevelOf('adventurer'), 1, 'adventurer remains starter mech after profile reset');

    // 7. Pause menu close button reads "Закрыть приложение" on Android, Garage exit medallion & Back both invoke exitApp()
    let exitCalled = 0;
    win.RaidAndroid.exitApp = () => { exitCalled++; };
    assert.equal(doc.querySelector('#menu-close').textContent, 'Закрыть приложение', 'Android pause menu button closes the app');
    doc.querySelector('#menu-close').click();
    assert.equal(exitCalled, 1, 'clicking Close App invokes RaidAndroid.exitApp()');
    const exitMedallion = doc.querySelector('#raid-exit-toggle');
    assert.equal(exitMedallion.hidden, false, 'Garage exit medallion is visible on Android');
    exitMedallion.click();
    assert.equal(exitCalled, 2, 'clicking Garage exit medallion invokes RaidAndroid.exitApp()');
    assert.equal(win.__RAID_ANDROID_BACK__(), false, 'root Back returns false');
    assert.equal(exitCalled, 3, 'root Back also calls RaidAndroid.exitApp() to close immediately');

    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('garage top bar actions: Telegram close (including async SDK load), four-button layout and sound controls live in settings', async () => {
  const stub = raidTelegramStub();
  // Do NOT pre-populate window.Telegram before boot: verify async <script> SDK load reveals #raid-exit-toggle!
  const b = await openMagitech({ url: testerRaidUrl, start: false });
  try {
    const win = b.dom.window, doc = win.document;
    assert.equal(doc.querySelector('#raid-exit-toggle').hidden, true, 'exit button stays hidden until Telegram SDK connects');
    const sdkScript = [...doc.querySelectorAll('script')].find(s => s.src.includes('telegram-web-app.js'));
    assert.ok(sdkScript, 'async Telegram SDK script injected');
    win.Telegram = { WebApp: stub.tg };
    sdkScript.onload();
    if (doc.querySelector('#updates-modal.show')) doc.querySelector('#updates-close').click();

    assert.deepEqual([...doc.querySelectorAll('.garage-topbar > *')].map(node => node.id), ['raid-lang-toggle', 'picker-updates', 'picker-visual', 'raid-exit-toggle']);
    assert.equal(doc.querySelector('#raid-exit-toggle').hidden, false, 'Telegram Mini App reveals Garage close action after async SDK connect');
    assert.equal(doc.querySelector('#raid-exit-toggle').getAttribute('aria-label'), 'Закрыть Mini App');
    const effects = doc.querySelector('#garage-sound-on');
    effects.click();
    assert.equal(doc.querySelector('#sound-on').checked, effects.checked, 'Garage effects setting mirrors the shared sound preference');
    const garageMusic = doc.querySelector('#garage-menu-music-on');
    garageMusic.click();
    assert.equal(win.localStorage.getItem('raid.magitech.menuMusic.v1'), 'off', 'Garage music setting persists the menu soundtrack preference');
    const battleMusic = doc.querySelector('#garage-battle-music-on');
    battleMusic.click();
    assert.equal(win.localStorage.getItem('raid.magitech.battleMusic.v1'), 'off', 'Garage battle music setting persists the combat soundtrack preference');
    assert.equal(doc.querySelector('#music-on').checked, false, 'Garage battle music switch syncs #music-on');
    doc.querySelector('#raid-exit-toggle').click();
    assert.ok(stub.calls.includes('close'), 'Garage close requests Telegram WebApp.close()');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech music resilience #81: recovers from ended, unexpected pause, and missed Telegram activated without restarting after manual mute', async () => {
  const stub = raidTelegramStub();
  let playCalls = 0, pauseCalls = 0, unlock;
  const b = await openMagitech({
    url: testerRaidUrl,
    setup(w) {
      w.Telegram = { WebApp: stub.tg };
      const listen = w.document.addEventListener.bind(w.document);
      w.document.addEventListener = (name, fn, options) => {
        if (name === 'pointerdown' && fn.name === 'unlockMaterialAudio') unlock = () => fn({ isTrusted: true });
        return listen(name, fn, options);
      };
      w.HTMLMediaElement.prototype.play = function () {
        if (this.id === 'raid-intro-music') playCalls++;
        return Promise.resolve();
      };
      w.HTMLMediaElement.prototype.pause = function () {
        if (this.id === 'raid-intro-music') pauseCalls++;
      };
    },
  });
  try {
    const w = b.dom.window, doc = w.document;
    const track = doc.querySelector('#raid-intro-music');
    assert.ok(track && typeof unlock === 'function');
    unlock();
    const afterUnlock = playCalls;
    assert.ok(afterUnlock >= 1, 'trusted tap starts intro music');

    // 1. Broken HTML loop on mobile WebView: ended restarts from 0
    track.currentTime = 123;
    track.dispatchEvent(new w.Event('ended'));
    assert.equal(track.currentTime, 0, 'ended resets currentTime to 0');
    assert.ok(playCalls > afterUnlock, 'ended immediately restarts playback');

    // 2. Unexpected OS/iOS pause while music is wanted recovers automatically
    const beforeUnexpectedPause = playCalls;
    track.dispatchEvent(new w.Event('pause'));
    await until(() => playCalls > beforeUnexpectedPause, 800);
    assert.ok(playCalls > beforeUnexpectedPause, 'unexpected pause auto-resumes soundtrack');

    // 3. Transient 'stalled' during healthy playback and 'abort' never trigger stutter/reload loops
    let loadCalls = 0;
    const origLoad = track.load?.bind(track);
    track.load = () => { loadCalls++; track.dispatchEvent(new w.Event('abort')); return origLoad?.(); };
    Object.defineProperty(track, 'paused', { configurable: true, get: () => false });
    track.currentTime = 12;
    track.dispatchEvent(new w.Event('stalled'));
    track.currentTime = 14.5;
    track.dispatchEvent(new w.Event('abort'));
    await new Promise(r => setTimeout(r, 2200));
    assert.equal(loadCalls, 0, 'transient stalled while currentTime advances and abort never call track.load()');
    delete track.paused;

    // 4. Missed Telegram 'activated' after transient 'deactivated' recovers on trusted tap
    stub.fire('deactivated');
    const afterDeactPlays = playCalls;
    assert.ok(pauseCalls >= 1, 'deactivated pauses music');
    unlock();
    assert.ok(playCalls > afterDeactPlays, 'trusted tap in visible document recovers stuck audioHostActive');

    // 5. Manual mute must NOT auto-resume on pause
    doc.querySelector('#menu-music-on').click();
    const afterMutePlays = playCalls;
    track.dispatchEvent(new w.Event('pause'));
    await new Promise(r => setTimeout(r, 400));
    assert.equal(playCalls, afterMutePlays, 'manually muted music stays muted');

    // Battle pause switch must restart the track directly from its activation
    // (Telegram Android can expire the gesture before a deferred change handler).
    doc.querySelector('#menu-btn').click();
    const battleMusic = doc.querySelector('#menu-music-on');
    assert.equal(battleMusic.checked, false, 'pause menu reflects the muted battle preference');
    const beforeBattleEnable = playCalls;
    battleMusic.click();
    assert.equal(battleMusic.checked, true);
    assert.ok(playCalls > beforeBattleEnable, 'enabling music from the battle pause menu starts playback');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech story #82: intro briefing, garage comms banter, stasis capsule unsealing, simulator note, ship log & EN switch', async () => {
  const b = await openMagitech({ start: false, dismissStory: false });
  const doc = b.dom.window.document;
  try {
    // 1. Fresh profile opens intro briefing right after update notice is closed
    await until(() => doc.querySelector('#story-intro-modal.show'));
    assert.ok(doc.querySelector('#story-intro-modal.show'), 'fresh profile shows AI activation intro briefing');
    assert.match(doc.querySelector('#story-intro-text').textContent, /Всё началось тогда/);
    for (let i = 0; i < 6; i++) doc.querySelector('#story-intro-next').click();
    assert.match(doc.querySelector('#story-intro-text').textContent, /симулятор-тренажёр/);
    doc.querySelector('#story-intro-next').click();
    assert.ok(!doc.querySelector('#story-intro-modal.show'), 'final intro click enters garage');
    assert.equal(b.raid.getStoryState().introSeen, true);

    // 2. Garage Comms shows text, has no manual cycle button, and rotates varied random banter
    assert.equal(doc.querySelector('#garage-comms-next'), null, 'manual comms cycle button is removed');
    const commsText = doc.querySelector('#garage-comms-text');
    assert.ok(commsText.textContent.length > 10, 'garage comms shows initial line');
    const seenLines = new Set([commsText.textContent]);
    for (let i = 0; i < 6; i++) {
      b.raid.cycleGarageComms();
      seenLines.add(commsText.textContent);
    }
    assert.ok(seenLines.size >= 5, 'garage comms cycles varied random banter lines without immediate repeats');

    // 3. Ship Log opens Chronicle & Pilot Dossiers and supports replaying intro
    doc.querySelector('#garage-journal-btn').click();
    assert.ok(doc.querySelector('#story-journal-modal.show'));
    assert.equal(doc.querySelectorAll('.story-chronicle-item').length, 9);
    assert.deepEqual([...doc.querySelectorAll('.story-chronicle-num')].map(n => n.textContent), ['#01', '#02', '#03', '#04', '#05', '#06', '#07', '#08', '#09']);
    assert.ok(doc.querySelector('.story-chronicle-item[data-chronicle-id="c01_wake"].is-open'));
    assert.ok(doc.querySelector('.story-chronicle-item[data-chronicle-id="c08_full_roster"].is-locked'));
    assert.ok(doc.querySelector('.story-chronicle-item[data-chronicle-id="c09_beer"]'));
    doc.querySelector('#story-tab-dossiers').click();
    assert.ok(doc.querySelector('.story-dossier-stack'), 'dossiers render as a compact filing-cabinet stack');
    assert.equal(doc.querySelectorAll('.story-dossier-card').length, 10, 'filing-cabinet lists all 10 pilots as compact strips');
    assert.equal(doc.querySelector('.story-dossier-chev'), null, 'filing-cabinet strips have no clutter arrows');
    const dedDossier = doc.querySelector('.story-dossier-card[data-dossier-id="adventurer"].is-open');
    assert.ok(dedDossier, 'unlocked pilot dossier strip is in the filing-cabinet stack');
    assert.ok(doc.querySelector('.story-dossier-card[data-dossier-id="barbarian"].is-locked'));
    // Pull a dossier card out right inside the filing-cabinet stack while keeping the other 9 strips visible
    dedDossier.click();
    const sheet = doc.querySelector('.story-dossier-stack .story-dossier-sheet[data-dossier-id="adventurer"].is-open');
    assert.ok(sheet, 'clicking a strip pulls out its full-readability dossier sheet in place');
    assert.equal(doc.querySelectorAll('.story-dossier-stack .story-dossier-card').length, 9, 'remaining 9 pilot strips stay visible in the stack');
    assert.equal(doc.querySelector('#story-dossier-prev'), null, 'pulled sheet omits prev/next arrows');
    assert.equal(doc.querySelector('#story-dossier-next'), null, 'pulled sheet omits prev/next arrows');
    assert.ok(sheet.querySelector('.story-dossier-bio')?.textContent.length > 20, 'pulled dossier renders full bio');
    assert.ok(sheet.querySelector('.story-dossier-ded'), 'pulled dossier includes Old Man reply');
    assert.ok(sheet.querySelector('.story-dossier-meta'), 'pulled dossier includes live combat stats');
    assert.equal(sheet.querySelectorAll('.story-sheet-stat').length, 3, 'pulled dossier shows 3-column combat stats');
    // Clicking another strip directly in the stack swaps the pulled card in place
    doc.querySelector('.story-dossier-stack .story-dossier-card[data-dossier-id="barbarian"]').click();
    assert.ok(doc.querySelector('.story-dossier-stack .story-dossier-sheet[data-dossier-id="barbarian"].is-locked'), 'tapping another strip pulls that card out in place');
    assert.equal(doc.querySelectorAll('.story-dossier-stack .story-dossier-card').length, 9, 'other 9 strips remain visible');
    // Return the pulled card back into the filing-cabinet stack
    doc.querySelector('#story-dossier-back').click();
    assert.equal(doc.querySelectorAll('.story-dossier-card').length, 10, 'Put Back returns all 10 compact strips');
    assert.equal(doc.querySelector('.story-dossier-sheet'), null, 'no sheet remains pulled after Put Back');
    doc.querySelector('#story-journal-close').click();
    assert.ok(!doc.querySelector('#story-journal-modal.show'));

    // 4. Stasis capsule unsealing scene works and translates cleanly to EN
    assert.equal(b.raid.showCapsuleReveal('barbarian'), true);
    assert.ok(doc.querySelector('#story-capsule-modal.show'));
    assert.match(doc.querySelector('#story-capsule-title').textContent, /Штурмовик/);
    assert.match(doc.querySelector('#story-capsule-ded-reply').textContent, /Щиты ему в смету/);
    b.raid.setLanguage('en');
    assert.match(doc.querySelector('#story-capsule-title').textContent, /Assault/);
    assert.doesNotMatch(doc.querySelector('#story-capsule-modal').textContent, /[А-Яа-яЁё]/, 'EN capsule modal has zero Cyrillic');
    doc.querySelector('#story-capsule-close').click();
    assert.ok(!doc.querySelector('#story-capsule-modal.show'));

    // 5. Easy difficulty shows Training Simulator note & plane remarks in region screen
    doc.querySelector('.picker-card-btn[data-class-id="adventurer"]').click();
    doc.querySelector('.mech-go-button').click();
    const diffSel = doc.querySelector('#difficulty-select');
    diffSel.value = '0';
    diffSel.dispatchEvent(new b.dom.window.Event('change', { bubbles: true }));
    assert.equal(doc.querySelector('#difficulty-sim-note').hidden, false);
    assert.match(doc.querySelector('#difficulty-sim-note').textContent, /Training simulator/);
    assert.match(doc.querySelector('#region-lore-line').textContent, /Old Man:/);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('built raid monthly Advent: month comes from today, packs load lazily, past months keep their progress', async () => {
  const fs = require('node:fs'), pathMod = require('node:path');
  const packDir = pathMod.join(root, 'miniapp_preview', 'content', 'advent');
  const packs = {
    '2027-01.json': JSON.parse(fs.readFileSync(pathMod.join(packDir, '2027-01.json'), 'utf8')),
    '2027-02.json': JSON.parse(fs.readFileSync(pathMod.join(packDir, '2027-02.json'), 'utf8')),
  };
  const manifest = { months: [
    { id: '2027-01', month: '2027-01', season: 'winter', label: 'Полюс', from: '2027-01-01', to: '2027-01-31', pack: '2027-01.json', art: [] },
    { id: '2027-02', month: '2027-02', season: 'winter', label: 'Грани', from: '2027-02-01', to: '2027-02-28', pack: '2027-02.json', art: [] },
  ] };
  const saved = {
    // Pack cache is content, not progress: one copy for every account.
    'raid:adventPack:v2': JSON.stringify({ savedAt: Date.now(), months: manifest.months, packs: { '2027-01': packs['2027-01.json'], '2027-02': packs['2027-02.json'] } }),
    'raid:magitech:advent:v2': JSON.stringify({
      events: {
        '2026-12': { days: { '1': { bestScore: 100, bestTurn: 60, completed: true, claimed: true, claimedAt: 11 } } },
        '2027-01': { days: { '3': { bestScore: 900, bestTurn: 70, completed: true, claimed: true, claimedAt: 22 } } },
      },
      dailyBest: {},
    }),
  };
  const b = await openMagitech({ saved, start: false, setup(w) {
    const RealDate = w.Date;
    w.Date = class extends RealDate {
      constructor(...args) { super(...(args.length ? args : ['2027-02-10T12:00:00Z'])); }
      static now() { return RealDate.parse('2027-02-10T12:00:00Z'); }
    };
    // Offline: nothing new may arrive, the cached months must carry the UI.
    w.fetch = () => Promise.reject(new Error('offline'));
  } });
  const doc = b.dom.window.document;
  try {
    // Array.from: the list is built inside the jsdom realm.
    const months = Array.from(b.raid.getAdventMonths(), m => m.id);
    assert.deepEqual(months, ['2026-12', '2027-01', '2027-02'], 'built-in December plus both cached months');
    assert.equal(b.raid.getAdventMonth().id, '2027-02', 'the month comes from today, not from a constant');
    // Progress is bucketed: neither December nor January was overwritten.
    assert.equal(b.raid.getAdventMonthState('2026-12').days['1'].bestScore, 100);
    assert.equal(b.raid.getAdventMonthState('2027-01').days['3'].bestScore, 900);

    b.raid.openAdventModal('contract');
    assert.equal(doc.querySelector('#advent-modal-title').textContent, 'Февральский Адвент — Грани');
    assert.equal(doc.querySelectorAll('.advent-cell').length, 25, '25 windows for the month');
    assert.equal(doc.querySelectorAll('.advent-cell.is-future').length, 15, 'Feb 10 opens the first 10 windows');
    const starNotes = [...doc.querySelectorAll('.ac-star-note')].map(n => n.textContent.trim());
    assert.deepEqual(starNotes, [
      '★ быстрый босс', '★★ двойной босс', '★ быстрый босс',
      '★★ двойной босс', '★ быстрый босс', '★★★ быстрый двойной',
      '★ быстрый босс', '★★ двойной босс', '★★★ быстрый двойной',
    ], 'all nine ★ days name their challenge in the list');

    // The ★ contract is shorter and knows its challenge.
    const starContract = b.raid.getDailyContract('2027-02-25');
    assert.equal(starContract.star, true);
    assert.equal(starContract.starChallenge, 'fast_double_boss');
    assert.ok(starContract.targetTurn < 50, 'a star day is a shorter sprint');
    assert.equal(b.raid.getDailyContract('2027-02-10').star, false);
    assert.match(doc.querySelector('.ahc-rule').textContent, /до 50-го хода/);
    doc.querySelector('.advent-cell[data-day="25"]').click();
    assert.match(doc.querySelector('.ahc-rule').textContent, /до 30-го хода/, 'a star day from a monthly pack uses its own target');
    b.raid.setLanguage('en');
    assert.match(doc.querySelector('.ahc-rule').textContent, /Reach turn 30/);
    b.raid.setLanguage('ru');

    // Archive navigation: back to January and December without touching today.
    doc.querySelector('#advent-month-prev').click();
    assert.equal(doc.querySelector('#advent-modal-title').textContent, 'Январский Адвент — Полюс');
    assert.equal(doc.querySelectorAll('.advent-cell.is-closed').length, 25, 'an earlier month is archived, not an unlimited catch-up');
    assert.equal(doc.querySelector('#advent-play-btn'), null);
    assert.match(doc.querySelector('.ahc-future-lock').textContent, /месяц завершён/i);
    doc.querySelector('#advent-month-prev').click();
    assert.equal(doc.querySelector('#advent-modal-title').textContent, 'Зимний Адвент и Контракт дня');
    assert.equal(doc.querySelector('#advent-month-prev').disabled, true, 'December is the first month kept');
    doc.querySelector('#advent-month-next').click();
    assert.equal(doc.querySelector('#advent-modal-title').textContent, 'Январский Адвент — Полюс');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

// Exercise the built Wardrobe with the actual monthly reward files. Month packs
// are shared content, not player progress, and may be missing or still loading.
function wardrobeRewardFixtures() {
  const fs = require('node:fs'), path = require('node:path');
  const dir = path.join(root, 'miniapp_preview', 'content', 'advent');
  const json = file => JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
  const manifest = json('manifest.json');
  // Most legacy scenarios deliberately start with the pre-spring index.
  manifest.months = manifest.months.filter(month => month.id === '2027-01' || month.id === '2027-02');
  return {
    manifest,
    packs: { '2027-01': json('2027-01.json'), '2027-02': json('2027-02.json') },
  };
}

function wardrobeClock(win, iso) {
  const RealDate = win.Date;
  win.Date = class extends RealDate {
    constructor(...args) { super(...(args.length ? args : [iso])); }
    static now() { return RealDate.parse(iso); }
  };
}

function wardrobeChips(doc, id) {
  const selector = id.startsWith('frame_')
    ? `.frame-chip[data-frame-id="${id}"]`
    : `.style-chip[data-cosmetic-id="${id}"]`;
  const chips = [...doc.querySelectorAll(selector)];
  assert.equal(chips.length, id.startsWith('frame_') ? 2 : 1, `visible chips for ${id}`);
  return chips;
}

// The wardrobe renders a tab only when it holds a cosmetic usable right now,
// so tests must find tabs by label, never by a fixed index.
function wardrobeTabByLabel(doc, re) {
  const tab = [...doc.querySelectorAll('.wardrobe-tab')].find(t => re.test(t.textContent));
  assert.ok(tab, `wardrobe tab matching ${re} exists`);
  tab.click();
  return tab;
}

function assertNoWardrobeChip(doc, id) {
  const selector = id.startsWith('frame_')
    ? `.frame-chip[data-frame-id="${id}"]`
    : `[data-cosmetic-id="${id}"]`;
  assert.equal(doc.querySelector(selector), null, `no chip rendered for ${id}`);
}

for (const lang of ['ru', 'en']) test(`magitech wardrobe hides every unowned reward from loaded schedules in ${lang}`, async () => {
  const { manifest, packs } = wardrobeRewardFixtures();
  const now = '2027-02-10T12:00:00Z';
  const b = await openMagitech({
    start: false,
    saved: { 'raid:adventPack:v2': JSON.stringify({ savedAt: Date.parse(now), months: manifest.months, packs }) },
    setup(w) { wardrobeClock(w, now); w.fetch = () => Promise.reject(new Error('offline')); },
  });
  const doc = b.dom.window.document, r = b.raid;
  try {
    r.setLanguage(lang);
    const before = JSON.stringify([r.readCosmeticsState(), r.readAdventState()]);
    r.openAdventModal('wardrobe');
    // The January/February schedules really are loaded — and a fresh player
    // owns nothing usable, so the wardrobe renders no tabs and no chips.
    for (const id of ['2027-01', '2027-02']) {
      assert.equal(r.getAdventMonths().find(month => month.id === id)?.rewards.length, 25,
        `the ${id} schedule is loaded`);
    }
    assert.equal(doc.querySelectorAll('.wardrobe-tab').length, 0, 'no usable cosmetics, no tabs');
    assert.equal(doc.querySelectorAll('.frame-chip[data-frame-id], .style-chip[data-cosmetic-id]').length, 0,
      'no cosmetic chips are rendered');
    let checked = 0;
    for (const month of r.getAdventMonths()) {
      for (const reward of month.rewards) {
        const ids = Array.isArray(reward.unlocks) ? reward.unlocks
          : ['trophy', 'lore'].includes(reward.kind) ? [] : [reward.id];
        for (const id of ids) {
          assertNoWardrobeChip(doc, id);
          checked++;
        }
      }
    }
    assert.ok(checked >= 50, `all categories and monthly rewards are checked, got ${checked}`);
    assert.doesNotMatch(doc.querySelector('#advent-body').textContent, /\b(?:ribbon|trail|frame|badge|title)_[a-z_]+\b/);
    assert.doesNotMatch(doc.querySelector('#advent-body').textContent, /День 0|Day 0/);
    const treeIds = Array.from(r.SEASONAL_WEEK_DAYS, day => day.rewardTrail).filter(Boolean);
    assert.equal(treeIds.length, 6);
    for (const id of treeIds) assertNoWardrobeChip(doc, id);
    assert.equal(JSON.stringify([r.readCosmeticsState(), r.readAdventState()]), before, 'viewing the wardrobe does not change progress');

    // Once unlocked, the reward appears as a usable chip and can be equipped.
    assert.equal(r.unlockCosmeticId('ribbon_frost', { sync: false }), true);
    r.openAdventModal('wardrobe');
    wardrobeTabByLabel(doc, /Дуга и след|Arc & trail/);
    const [unlocked] = wardrobeChips(doc, 'ribbon_frost');
    assert.equal(unlocked.disabled, false);
    assert.equal(unlocked.querySelector('.style-chip-unlock'), null);
    assert.ok(unlocked.querySelector('.style-chip-label')?.textContent.trim(), 'the usable chip shows its name');
    unlocked.click();
    assert.equal(r.readCosmeticsState().equipped.ribbon, 'ribbon_frost');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

for (const lang of ['ru', 'en']) test(`magitech wardrobe shows nothing without a manifest or packs in ${lang}`, async () => {
  const now = '2027-02-10T12:00:00Z', requests = [];
  const b = await openMagitech({
    start: false, url: 'https://raid.test/?adventBase=off',
    setup(w) {
      wardrobeClock(w, now);
      w.fetch = url => { requests.push(String(url)); return Promise.reject(new Error('offline')); };
    },
  });
  const doc = b.dom.window.document, r = b.raid;
  try {
    r.setLanguage(lang);
    r.openAdventModal('wardrobe');
    // No manifest and no packs: a fresh player still sees no tabs and no
    // chips — missing schedules never invent greyed-out placeholders.
    assert.equal(doc.querySelectorAll('.wardrobe-tab').length, 0, 'no usable cosmetics, no tabs');
    for (const id of ['frame_frost', 'frame_polaris', 'ribbon_frost', 'ribbon_blizzard_drift',
      'badge_polar_flare', 'title_polar_light']) assertNoWardrobeChip(doc, id);
    assert.equal(doc.querySelector('[data-cosmetic-id="trail_ice_cyclone"]'), null, 'retired trails are hidden unless already owned');
    for (const day of r.SEASONAL_WEEK_DAYS) if (day.rewardTrail) assertNoWardrobeChip(doc, day.rewardTrail);
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.ok(!requests.some(url => url.includes('/content/advent/')), 'offline mode does not request monthly data');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech wardrobe packs load lazily, deduplicate startup, and retry offline packs', async () => {
  const { manifest, packs } = wardrobeRewardFixtures();
  // An unloaded earlier month must never inherit December's fallback schedule.
  manifest.months.unshift({ id: '2026-11', from: '2026-11-01', to: '2026-11-30', pack: '2026-11.json' });
  const now = '2027-01-10T12:00:00Z', calls = [];
  let resolveJanuary, februaryOnline = false, clock = Date.parse(now);
  const b = await openMagitech({
    start: false,
    saved: { 'raid:adventPack:v2': JSON.stringify({ savedAt: Date.parse(now), months: manifest.months, packs: {} }) },
    setup(w) {
      const RealDate = w.Date;
      w.Date = class extends RealDate {
        constructor(...args) { super(...(args.length ? args : [clock])); }
        static now() { return clock; }
      };
      w.fetch = url => {
        const path = String(url);
        if (path.includes('/content/advent/')) calls.push(path);
        if (path.endsWith('/2027-01.json')) return new Promise(resolve => { resolveJanuary = resolve; });
        if (path.endsWith('/2027-02.json') && februaryOnline) return Promise.resolve({ ok: true, json: async () => packs['2027-02'] });
        return Promise.reject(new Error('offline'));
      };
    },
  });
  const doc = b.dom.window.document, r = b.raid;
  try {
    await until(() => Boolean(resolveJanuary)); // startup requested the active month
    clock = Date.parse('2027-02-10T12:00:00Z');
    const before = JSON.stringify([r.readCosmeticsState(), r.readAdventState()]);
    r.openAdventModal('wardrobe');
    await until(() => calls.some(url => url.endsWith('/2027-02.json')) && calls.some(url => url.endsWith('/2026-11.json')));
    assert.equal(calls.filter(url => url.endsWith('/2027-01.json')).length, 1, 'startup and wardrobe share the in-flight January fetch');
    // A fresh player owns nothing usable: tabs/chips stay absent while the
    // schedule requests run, before and after each pack arrives.
    assert.equal(doc.querySelectorAll('.wardrobe-tab').length, 0, 'no usable cosmetics, no tabs');
    for (const id of ['ribbon_frost', 'ribbon_blizzard_drift', 'ribbon_glacier_blue', 'trail_sparkler']) {
      assertNoWardrobeChip(doc, id);
    }
    const body = doc.querySelector('#advent-body');
    const intro = body.firstElementChild;
    body.scrollTop = 37;

    resolveJanuary({ ok: true, json: async () => packs['2027-01'] });
    await until(() => r.getAdventMonths().some(month => month.id === '2027-01' && month.rewards.length === 25));
    assert.equal(body.firstElementChild, intro, 'pack arrival does not rebuild the visible wardrobe');
    assert.equal(body.scrollTop, 37, 'pack arrival preserves scroll position');
    assertNoWardrobeChip(doc, 'ribbon_blizzard_drift');
    assertNoWardrobeChip(doc, 'ribbon_glacier_blue');
    assert.equal(JSON.stringify([r.readCosmeticsState(), r.readAdventState()]), before, 'fetching packs does not change player progress');

    // Startup and the wardrobe may each try an immediately-failed request.
    // The next visit must still retry once, without refetching January.
    await new Promise(resolve => setImmediate(resolve));
    const failedFebruaryRequests = calls.filter(url => url.endsWith('/2027-02.json')).length;
    assert.ok(failedFebruaryRequests >= 1);
    februaryOnline = true;
    r.closeAdventModal();
    r.openAdventModal('wardrobe');
    await until(() => r.getAdventMonths().some(month => month.id === '2027-02' && month.rewards.length === 25));
    assert.equal(calls.filter(url => url.endsWith('/2027-02.json')).length, failedFebruaryRequests + 1);
    assert.equal(calls.filter(url => url.endsWith('/2027-01.json')).length, 1);
    assertNoWardrobeChip(doc, 'ribbon_glacier_blue');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech wardrobe discovers a manifest that arrives after it opens', async () => {
  const { manifest, packs } = wardrobeRewardFixtures();
  const now = '2027-01-10T12:00:00Z', calls = [];
  let resolveManifest, resolveJanuary;
  const b = await openMagitech({
    start: false,
    setup(w) {
      wardrobeClock(w, now);
      w.fetch = url => {
        const path = String(url);
        if (path.includes('/content/advent/')) calls.push(path);
        if (path.endsWith('/manifest-v3.json')) return new Promise(resolve => { resolveManifest = resolve; });
        if (/\/2027-01(?:-v2)?\.json$/.test(path)) return new Promise(resolve => { resolveJanuary = resolve; });
        return Promise.reject(new Error('offline'));
      };
    },
  });
  const doc = b.dom.window.document, r = b.raid;
  try {
    await until(() => Boolean(resolveManifest) && Boolean(resolveJanuary));
    r.openAdventModal('wardrobe');
    assertNoWardrobeChip(doc, 'ribbon_magnetic_field');
    const intro = doc.querySelector('#advent-body').firstElementChild;
    resolveManifest({ ok: true, json: async () => manifest });
    resolveJanuary({ ok: true, json: async () => packs['2027-01'] });
    await until(() => r.getAdventMonths().some(month => month.id === '2027-01' && month.rewards.length === 25));
    assert.equal(doc.querySelector('#advent-body').firstElementChild, intro, 'manifest arrival does not rebuild the wardrobe');
    assertNoWardrobeChip(doc, 'ribbon_magnetic_field');
    assert.equal(doc.querySelector('[data-cosmetic-id="ribbon_glacier_blue"]'), null, 'February remains hidden');
    assertNoWardrobeChip(doc, 'trail_sparkler');
    assert.equal(calls.filter(url => url.endsWith('/manifest-v3.json')).length, 1, 'startup and wardrobe share the manifest request');
    assert.equal(calls.filter(url => /\/2027-01(?:-v2)?\.json$/.test(url)).length, 1, 'the built-in index fetches the known pack without waiting');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech wardrobe catches a startup pack that arrives while the manifest is refreshing', async () => {
  const { manifest, packs } = wardrobeRewardFixtures();
  const now = '2027-01-10T12:00:00Z';
  let clock = Date.parse(now), resolveJanuary, resolveManifest;
  const calls = [];
  const b = await openMagitech({
    start: false,
    saved: { 'raid:adventPack:v2': JSON.stringify({ savedAt: clock, months: manifest.months, packs: {} }) },
    setup(w) {
      wardrobeClock(w, now);
      w.Date.now = () => clock;
      w.fetch = url => {
        const path = String(url);
        if (path.includes('/content/advent/')) calls.push(path);
        if (path.endsWith('/2027-01.json')) return new Promise(resolve => { resolveJanuary = resolve; });
        if (path.endsWith('/manifest-v3.json')) return new Promise(resolve => { resolveManifest = resolve; });
        return Promise.reject(new Error('offline'));
      };
    },
  });
  const doc = b.dom.window.document, r = b.raid;
  try {
    await until(() => Boolean(resolveJanuary));
    // The cache becomes stale after startup began loading January. The
    // wardrobe now waits for a manifest refresh while that pack is in flight.
    clock += 2 * 86_400_000;
    r.openAdventModal('wardrobe');
    assertNoWardrobeChip(doc, 'ribbon_blizzard_drift');
    await until(() => Boolean(resolveManifest));
    resolveJanuary({ ok: true, json: async () => packs['2027-01'] });
    await until(() => r.getAdventMonths().some(month => month.id === '2027-01' && month.rewards.length === 25));
    assert.equal(calls.filter(url => url.endsWith('/2027-02.json')).length, 0,
      'the wardrobe is still waiting for the manifest refresh');
    resolveManifest({ ok: true, json: async () => manifest });
    // The refreshed manifest is published (revision 3 in the v4 cache); the
    // wardrobe then finds January already loaded and February not due yet.
    await until(() => {
      try { return JSON.parse(b.dom.window.localStorage.getItem('raid:adventPack:v4') || 'null')?.revision === 3; }
      catch { return false; }
    });
    assert.equal(calls.filter(url => url.endsWith('/2027-02.json')).length, 0, 'February is not due in January');
    assertNoWardrobeChip(doc, 'ribbon_blizzard_drift');
    assert.equal(calls.filter(url => url.endsWith('/2027-01.json')).length, 1, 'already-arrived pack is not fetched again');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech wardrobe hides unowned rewards, honoring normalized unlock lists, including legendary bundles', async () => {
  const { manifest, packs } = wardrobeRewardFixtures();
  const january = JSON.parse(JSON.stringify(packs['2027-01']));
  // Explicit unlocks override id, exactly as the actual claim path does.
  january.rewards[1].unlocks = [];
  january.rewards[24].unlocks = ['frame_polaris', 'ribbon_glacier_blue'];
  const now = '2027-02-10T12:00:00Z';
  const b = await openMagitech({
    start: false,
    saved: { 'raid:adventPack:v2': JSON.stringify({ savedAt: Date.parse(now), months: manifest.months, packs: { '2027-01': january } }) },
    setup(w) { wardrobeClock(w, now); w.fetch = () => Promise.reject(new Error('offline')); },
  });
  const doc = b.dom.window.document;
  try {
    b.raid.openAdventModal('wardrobe');
    // Nothing is owned, so nothing is rendered — whatever the schedules say.
    assert.equal(doc.querySelectorAll('.wardrobe-tab').length, 0, 'no usable cosmetics, no tabs');
    for (const id of ['frame_polaris', 'ribbon_blizzard_drift', 'ribbon_glacier_blue',
      'ribbon_snap_star', 'title_snap_lord']) assertNoWardrobeChip(doc, id);
    // The normalized lists themselves are honored exactly as the claim path
    // reads them: day 2 grants nothing, day 25 grants the whole bundle.
    const jan = b.raid.getAdventMonths().find(month => month.id === '2027-01');
    assert.equal(jan.rewards.length, 25, 'the January schedule is loaded');
    assert.deepEqual([...b.raid.getAdventDayConfig(2, jan).unlocks], [], 'an explicit empty list overrides the day id');
    assert.deepEqual([...b.raid.getAdventDayConfig(25, jan).unlocks], ['frame_polaris', 'ribbon_glacier_blue'],
      'the legendary bundle keeps both items');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech wardrobe does not trust an invalid cached month schedule', async () => {
  const { manifest, packs } = wardrobeRewardFixtures();
  const january = JSON.parse(JSON.stringify(packs['2027-01']));
  january.rewards[1].day = 3; // 25 entries alone do not make a valid schedule.
  const now = '2027-01-10T12:00:00Z';
  const b = await openMagitech({
    start: false,
    saved: { 'raid:adventPack:v2': JSON.stringify({ savedAt: Date.parse(now), months: manifest.months, packs: { '2027-01': january } }) },
    setup(w) { wardrobeClock(w, now); w.fetch = () => Promise.reject(new Error('offline')); },
  });
  const doc = b.dom.window.document;
  try {
    b.raid.openAdventModal('wardrobe');
    for (const id of ['frame_polaris', 'frame_frost', 'ribbon_blizzard_drift', 'ribbon_frost', 'trail_sparkler']) {
      assertNoWardrobeChip(doc, id);
    }
    // The invalid January pack (day numbers out of order) is rejected
    // outright: January stays an unloaded manifest promise, while the
    // built-in December schedule remains available.
    const months = b.raid.getAdventMonths();
    assert.equal(months.find(month => month.id === '2027-01').rewards.length, 0,
      'the invalid cached January schedule is not published');
    assert.equal(months.find(month => month.id === '2026-12').rewards.length, 25,
      'the built-in December schedule is intact');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

for (const lang of ['ru', 'en']) test(`magitech Advent gift guidance follows the selected contract in ${lang}`, async () => {
  const b = await openMagitech({ start: false, setup(w) {
    const RealDate = w.Date;
    w.Date = class extends RealDate {
      constructor(...args) { super(...(args.length ? args : ['2026-12-06T12:00:00Z'])); }
      static now() { return RealDate.parse('2026-12-06T12:00:00Z'); }
    };
  } });
  const doc = b.dom.window.document, r = b.raid;
  try {
    r.setLanguage(lang);
    r.openAdventModal('contract', 5);
    for (const [day, target] of [[5, 50], [6, 30]]) {
      if (day === 6) doc.querySelector('.advent-cell[data-day="6"]').click();
      const contract = r.getDailyContract(`2026-12-0${day}`);
      assert.equal(contract.targetTurn, target);
      const rule = doc.querySelector('.ahc-rule').textContent;
      assert.match(rule, lang === 'ru' ? new RegExp(`до ${target}-го хода`) : new RegExp(`Reach turn ${target}`));
      assert.match(rule, /100/, 'Sprint victory is at turn 100 even on a star day');

      doc.querySelector('#advent-play-btn').click();
      assert.equal(r.state.dailyContract.targetTurn, target);
      const flash = doc.querySelector('#flash').textContent;
      assert.match(flash, new RegExp(`${target}\\+`));
      assert.match(flash, lang === 'ru' ? /Победи в Спринте за ★/ : /Win the Sprint for ★/);
      if (day === 6) assert.doesNotMatch(flash, /50/, 'do not promise a star for turn 50');

      r.state.turn = target - 2;
      endBuiltRaid(r);
      await until(() => r.state.pendingModal === 'gameover' && doc.querySelector('#modal.show .gdc-text'));
      assert.equal(r.state.turn, target - 1);
      const result = doc.querySelector('.gdc-text').textContent;
      assert.match(result, lang === 'ru' ? new RegExp(`нужен ${target}-й ход`) : new RegExp(`need turn ${target}`));
      doc.querySelector('.gdc-open-btn').click();
      assert.equal(doc.querySelector('#advent-claim-btn'), null, 'one turn short cannot claim the gift');
    }

    // Exactly turn 30 opens the Day 6 gift, with no change to the rules.
    doc.querySelector('#advent-play-btn').click();
    r.state.turn = 29;
    endBuiltRaid(r);
    await until(() => r.state.pendingModal === 'gameover' && doc.querySelector('#modal.show .gdc-text'));
    assert.equal(r.state.turn, 30);
    assert.equal(r.readAdventState().events['2026-12'].days['6'].completed, true);
    doc.querySelector('.gdc-open-btn').click();
    assert.ok(doc.querySelector('#advent-claim-btn'));
    doc.querySelector('#advent-claim-btn').click();
    assert.ok(r.readCosmeticsState().unlocked.includes('title_snow_catcher'));

    // The shorter gift target does not end Sprint or award its victory at 50.
    const star = r.getDailyContract('2026-12-06');
    r.newGame(star.seed, star);
    r.state.board = Array.from({ length: 36 }, () => ({ type: 'sword' }));
    r.state.turn = 49; r.state.poison = 0;
    r.endEnemyTurn();
    assert.equal(r.state.turn, 50);
    assert.equal(r.state.won, false);
    assert.equal(r.state.over, false);
    r.state.turn = 99;
    r.endEnemyTurn();
    assert.equal(r.state.turn, 100);
    assert.equal(r.state.won, true);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech Daily Top shows mixed pilots and their earned badge and title', async () => {
  const calls = [];
  const rival = {
    rank: 1, tg_id: -10000000001, display_name: 'Пилот #5839', class_id: 'ranger',
    score: 246, turn: 37, kills: 15, won: false, badge: 'badge_snowflake',
    title: 'title_snow_catcher', is_me: false,
  };
  const human = { ...rival, rank: 2, tg_id: 9001, display_name: 'Алиса', score: 200,
    badge: '', title: '', is_me: true };
  const b = await openMagitech({
    start: false,
    url: 'https://raid.test/lunapark-raid-magitech.html?api=https://api.example.test',
    setup(win) {
      const RealDate = win.Date;
      win.Date = class extends RealDate {
        constructor(...args) { super(...(args.length ? args : ['2026-12-06T12:00:00Z'])); }
        static now() { return RealDate.parse('2026-12-06T12:00:00Z'); }
      };
      win.Telegram = { WebApp: { initData: 'user=%7B%22id%22%3A9001%7D&hash=ok', ready() {}, expand() {} } };
      win.fetch = async url => {
        const parsed = new URL(String(url));
        calls.push(parsed);
        const date = parsed.searchParams.get('date');
        if (parsed.pathname === '/api/raid/daily/v3/leaderboard') return {
          ok: true, status: 200, json: async () => ({
            ok: true, daily_date: date, total_players: 2, entries: [rival, human], me: human,
          }),
        };
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      };
    },
  });
  try {
    const doc = b.dom.window.document;
    b.raid.openAdventModal('daily_top');
    await until(() => doc.querySelectorAll('.daily-top-list .lb-row').length === 2);
    const rows = [...doc.querySelectorAll('.daily-top-list .lb-row')];
    assert.match(rows[0].textContent, /Пилот #5839/);
    assert.equal(rows[0].querySelector('.lb-cos-badge').textContent, '❄️');
    assert.equal(rows[0].querySelector('.lb-cos-title').textContent, '«Ловец снежинок»');
    assert.match(rows[1].textContent, /Алиса/);
    assert.equal(rows[0].className, rows[1].className.replace(' is-me', ''), 'both pilots use the same card');
    assert.ok(rows[1].classList.contains('is-me'));
    assert.ok(calls.some(url => url.pathname === '/api/raid/daily/v3/leaderboard'
      && url.searchParams.get('date') === '2026-12-06'));

    // A monthly callsign must be named on the leaderboard even offline, not
    // disappear because its Russian string was filed under frame names.
    rival.title = 'title_polar_light';
    doc.querySelector('.dtb-btn[data-mode="yesterday"]').click();
    await until(() => calls.some(url => url.pathname === '/api/raid/daily/v3/leaderboard'
      && url.searchParams.get('date') === '2026-12-05'));
    await until(() => doc.querySelectorAll('.daily-top-list .lb-row').length === 2);
    assert.match(doc.querySelector('.dtb-meta').textContent, /2026-12-05/);
    assert.equal(doc.querySelector('.daily-top-list .lb-cos-title').textContent, '«Полярное сияние»');
    b.raid.setLanguage('en');
    await until(() => doc.querySelector('.daily-top-list .lb-cos-title')?.textContent === '«Polar Light»');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('Daily Top rollout: the built game submits its frozen boss rules to the versioned API', async () => {
  const calls = [];
  const b = await openMagitech({
    start: false,
    url: 'https://raid.test/lunapark-raid-magitech.html?api=https://api.example.test',
    setup(w) {
      wardrobeClock(w, '2026-12-09T12:00:00Z');
      w.Telegram = { WebApp: { initData: 'user=%7B%22id%22%3A9001%7D&hash=ok', ready() {}, expand() {} } };
      w.fetch = async (url, options = {}) => {
        const path = new URL(String(url)).pathname;
        if (path === '/api/raid/daily/v3/submit') {
          const payload = JSON.parse(options.body); calls.push({ path, payload });
          return { ok: true, status: 200, json: async () => ({
            ok: true, rank: 2, total_players: 3, ruleset: payload.daily_challenge ? 'current' : 'legacy',
          }) };
        }
        calls.push({ path });
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      };
    },
  });
  const r = b.raid, doc = b.dom.window.document;
  try {
    const current = r.getDailyContract('2026-12-09');
    assert.equal(current.starChallenge, 'double_boss');
    r.newGame(current.seed, current);
    r.state.turn = 29; endBuiltRaid(r);
    await until(() => doc.querySelector('.gdc-rank')?.textContent.includes('#2'));
    assert.match(doc.querySelector('.gdc-rank').textContent, /Дневной Топ/);
    assert.equal(calls.find(c => c.payload)?.payload.daily_challenge, 'double_boss');

    // This snapshot represents a battle begun on the previous build.
    const old = { ...current, star: false, starChallenge: '', targetTurn: 50, goldTurn: 100 };
    r.setLanguage('en');
    r.newGame(old.seed, old);
    r.state.turn = 49; endBuiltRaid(r);
    await until(() => calls.filter(c => c.payload).length === 2
      && doc.querySelector('.gdc-rank')?.textContent.includes('Previous-rules'));
    assert.equal(calls.filter(c => c.payload)[1].payload.daily_challenge, '');
    assert.equal(r.readAdventState().events['2026-12'].days['9'].completed, true);
    assert.equal(calls.some(c => c.path === '/api/raid/daily/submit'), false);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('Daily Top rollout: an old server never receives a new score and the local result stays visible', async () => {
  const calls = [];
  const b = await openMagitech({
    start: false,
    url: 'https://raid.test/lunapark-raid-magitech.html?api=https://api.example.test',
    setup(w) {
      wardrobeClock(w, '2026-12-09T12:00:00Z');
      w.Telegram = { WebApp: { initData: 'user=%7B%22id%22%3A9001%7D&hash=ok', ready() {}, expand() {} } };
      w.fetch = async url => {
        const path = new URL(String(url)).pathname; calls.push(path);
        if (path.startsWith('/api/raid/daily/v3/')) return { ok: false, status: 404, json: async () => ({ error: 'not_found' }) };
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      };
    },
  });
  const r = b.raid, doc = b.dom.window.document;
  try {
    r.openAdventModal('daily_top');
    await until(() => doc.querySelector('.daily-top-list')?.textContent.includes('обновляется'));
    const contract = r.getDailyContract('2026-12-09');
    r.newGame(contract.seed, contract);
    r.state.turn = 29; endBuiltRaid(r);
    await until(() => doc.querySelector('.gdc-rules-notice'));
    assert.match(doc.querySelector('.gdc-rules-notice').textContent, /Результат сохранён/);
    assert.equal(r.readAdventState().events['2026-12'].days['9'].completed, true);
    assert.ok(r.readAdventState().dailyBest['2026-12-09']);
    assert.ok(calls.includes('/api/raid/daily/v3/submit'));
    assert.equal(calls.includes('/api/raid/daily/submit'), false);
    assert.equal(calls.includes('/api/raid/daily/leaderboard'), false);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech advent claim: pauses garage snow while open, zero localStorage/reflow in snow rAF, equips multi-unlock & trophy days cleanly', async () => {
  let lsGets = 0;
  let rectCalls = 0;
  let rafCalls = 0;
  let fillCalls = 0;
  // v2 progress lives per month: December's bucket, not a flat `days` map.
  const adventSeed = {
    events: {
      '2026-12': {
        days: {
          '1': { bestScore: 4200, bestTurn: 60, completed: true, won: false, claimed: false },
          '7': { bestScore: 6800, bestTurn: 100, completed: true, won: true, claimed: false },
          '25': { bestScore: 9500, bestTurn: 100, completed: true, won: true, claimed: false },
        },
      },
    },
    dailyBest: {},
  };
  const b = await openMagitech({
    start: false,
    saved: {
      'raid:magitech:advent:v2': JSON.stringify(adventSeed),
    },
    setup(w) {
      // Fix clock to Dec 25 so Days 1, 7, 25 are all unlockable regardless of host date.
      const RealDate = w.Date;
      w.Date = class extends RealDate {
        constructor(...args) { super(...(args.length ? args : ['2026-12-25T12:00:00Z'])); }
        static now() { return RealDate.parse('2026-12-25T12:00:00Z'); }
      };
      w.HTMLCanvasElement.prototype.getContext = () => ({
        setTransform() {},
        clearRect() {},
        beginPath() {},
        moveTo() {},
        arc() {},
        fill() { fillCalls++; },
      });
      const origGet = w.Storage.prototype.getItem;
      w.Storage.prototype.getItem = function (k) { lsGets++; return origGet.call(this, k); };
      const origRect = w.Element.prototype.getBoundingClientRect;
      w.Element.prototype.getBoundingClientRect = function () { rectCalls++; return origRect.call(this); };
      const origRaf = w.requestAnimationFrame;
      w.requestAnimationFrame = function (cb) { rafCalls++; return origRaf.call(this, cb); };
    },
  });
  const doc = b.dom.window.document;
  try {
    const snowCanvas = doc.querySelector('#garage-snow-canvas');
    assert.ok(snowCanvas, 'garage snow canvas exists');

    // 1. Open Advent on Day 1 and click "Забрать подарок дня #1"
    b.raid.openAdventModal('contract', 1);
    const claimDay1 = doc.querySelector('#advent-claim-btn');
    assert.ok(claimDay1, 'Day 1 claim button is rendered');
    lsGets = rectCalls = rafCalls = fillCalls = 0;
    claimDay1.click();

    const banner = doc.querySelector('#advent-reward-banner');
    assert.equal(banner.hidden, false, 'reward banner appears immediately after claiming Day 1');
    assert.equal(doc.querySelector('#advent-claim-btn'), null, 'claim button is replaced by claimed pill');
    assert.equal(b.raid.readCosmeticsState().equipped.snow, true, 'Day 1 auto-enables garage snow');
    // Snow MUST remain paused while Advent modal covers the garage!
    assert.equal(snowCanvas.hidden, true, 'garage snow stays hidden while Advent modal is open');
    assert.equal(rafCalls, 0, 'no snow rAF scheduled while Advent modal is open');

    // 2. Close Advent modal -> return to Garage -> snow starts cleanly with zero localStorage & zero reflow per frame
    b.raid.closeAdventModal();
    assert.equal(snowCanvas.hidden, false, 'garage snow resumes after closing Advent modal');
    lsGets = rectCalls = rafCalls = fillCalls = 0;
    await new Promise(r => setTimeout(r, 220));
    assert.ok(rafCalls > 0 && fillCalls > 0, 'garage snow animates in Garage');
    assert.equal(lsGets, 0, 'snow rAF loop performs zero localStorage reads');
    assert.equal(rectCalls, 0, 'snow rAF loop performs zero getBoundingClientRect reflows');

    // 3. Re-opening Advent immediately pauses snow again; Day 25 multi-unlock equips both cosmetics cleanly
    b.raid.openAdventModal('contract', 25);
    assert.equal(snowCanvas.hidden, true, 're-opening Advent pauses garage snow');
    doc.querySelector('#advent-claim-btn').click();
    assert.equal(banner.hidden, false);
    const equipBtn = banner.querySelector('.arb-equip-btn');
    assert.ok(equipBtn, 'Day 25 reward banner offers equip button');
    equipBtn.click();
    const cos25 = b.raid.readCosmeticsState();
    assert.equal(cos25.equipped.ribbon, 'ribbon_snap_star');
    assert.equal(cos25.equipped.title, 'title_snap_lord');
    assert.equal(banner.hidden, true);

    // 4. Trophy day (Day 7) unlocks a mech / capsule and cleanly closes Advent on OK
    b.raid.openAdventModal('contract', 7);
    doc.querySelector('#advent-claim-btn').click();
    assert.equal(banner.hidden, false);
    banner.querySelector('.arb-ok-btn').click();
    assert.equal(doc.querySelector('#advent-modal').classList.contains('show'), false, 'trophy OK closes Advent before capsule reveal');
    assert.ok(doc.querySelector('#story-capsule-modal.show'), 'stasis capsule modal opens after trophy day claim');
    doc.querySelector('#story-capsule-close').click();
    assert.equal(doc.querySelector('#story-capsule-modal').classList.contains('show'), false);

    // 5. Daily Contract seed guarantees identical starting board AND identical special-enemy sequence
    // even when earlier turns spawn different counts of ordinary skulls; pause-menu restart preserves daily seed.
    const contract = b.raid.getDailyContract('2026-12-02', 2);
    b.raid.newGame(contract.seed, contract);
    const boardA = b.raid.state.board.map(c => c.type).join(',');
    // Simulate 1st attempt spawning 3 ordinary skulls before specials
    for (let i = 0; i < 3; i++) b.raid.makeSkull(false, false);
    const specialsA = Array.from({ length: 5 }, () => b.raid.makeSkull(false, true).type);

    // Restart via pause menu (#menu-restart -> #restart-confirm) must keep the exact same Daily Contract & seed
    doc.querySelector('#menu-restart').click();
    assert.ok(doc.querySelector('#restart-modal.show'), 'pause restart asks confirmation during live Daily Contract');
    doc.querySelector('#restart-confirm').click();
    assert.equal(b.raid.state.dailyContract?.date, contract.date, 'pause restart keeps Daily Contract');
    assert.equal(b.raid.state.seed, contract.seed, 'pause restart keeps identical Daily Contract seed');
    const boardB = b.raid.state.board.map(c => c.type).join(',');
    assert.equal(boardB, boardA, 'Daily Contract restart produces identical starting board');
    // Simulate 2nd attempt spawning 11 ordinary skulls (divergent RNG stream 1) before specials
    for (let i = 0; i < 11; i++) b.raid.makeSkull(false, false);
    const specialsB = Array.from({ length: 5 }, () => b.raid.makeSkull(false, true).type);
    assert.deepEqual(specialsB, specialsA, 'Daily Contract special-enemy roster stays identical on the same seed regardless of prior skull count');

    // 6. Opening Advent from a finished Daily Contract Game Over screen must NOT let
    // finishedRunView()'s capture-phase click/pointerdown guard freeze Advent controls (#97).
    const contractDay3 = b.raid.getDailyContract('2026-12-03', 3);
    b.raid.newGame(contractDay3.seed, contractDay3);
    b.raid.state.turn = 59;
    b.raid.state.score = 296;
    endBuiltRaid(b.raid);
    await until(() => b.raid.state.pendingModal === 'gameover' && doc.querySelector('#modal.show'));
    const openFromGameover = doc.querySelector('.gdc-open-btn');
    assert.ok(openFromGameover, 'Game Over shows Daily Contract "Open Advent" button');
    openFromGameover.click();
    assert.ok(doc.querySelector('#advent-modal.show'), 'Advent modal opens on top of Game Over');

    const claimDay3 = doc.querySelector('#advent-claim-btn');
    assert.ok(claimDay3, 'Day 3 claim button is visible in Advent opened from Game Over');
    const pdEvt = new b.dom.window.Event('pointerdown', { bubbles: true, cancelable: true });
    claimDay3.dispatchEvent(pdEvt);
    assert.equal(pdEvt.defaultPrevented, false, 'finishedRunView capture guard must not swallow pointerdown in Advent');
    const clickEvt = new b.dom.window.MouseEvent('click', { bubbles: true, cancelable: true });
    claimDay3.dispatchEvent(clickEvt);
    assert.equal(clickEvt.defaultPrevented, false, 'finishedRunView capture guard must not swallow click in Advent');
    assert.equal(banner.hidden, false, 'Day 3 reward banner opens immediately from Game Over -> Advent');
    assert.equal(doc.querySelector('#advent-claim-btn'), null, 'Day 3 claim button is cleared after claim');

    const equipDay3 = banner.querySelector('.arb-equip-btn');
    assert.ok(equipDay3, 'Day 3 banner shows Equip button for ribbon_frost');
    equipDay3.dispatchEvent(new b.dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
    assert.equal(b.raid.readCosmeticsState().equipped.ribbon, 'ribbon_frost', 'Equip works from Game Over -> Advent');
    assert.equal(banner.hidden, true, 'Reward banner closes after Equip');

    doc.querySelector('#advent-close').dispatchEvent(new b.dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
    assert.equal(doc.querySelector('#advent-modal').classList.contains('show'), false, 'Close button closes Advent over Game Over');
    assert.ok(doc.querySelector('#modal.show'), 'Underlying Game Over modal stays intact after closing Advent');

    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech beer challenges (#91): seed & roster replay, rented mech, save isolation, weekly tab, notices & combat frame', async () => {
  const apiCalls = [];
  const mockFetch = async (url, init = {}) => {
    const u = String(url);
    const method = (init && init.method) || 'GET';
    const body = init && init.body ? JSON.parse(init.body) : null;
    apiCalls.push({ url: u, method, body });
    if (u.includes('/api/raid/challenges/submit')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, beaten: true, already_beaten: false, margin: (body?.score || 0) - 900, week_key: '2026-W48' }),
      };
    }
    if (u.includes('/api/raid/challenges/ack')) {
      return { ok: true, status: 200, json: async () => ({ ok: true, acked: 1 }) };
    }
    if (u.includes('/api/raid/challenges/leaderboard')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          mode: 'current',
          week_key: '2026-W48',
          current_week_key: '2026-W48',
          prev_week_key: '2026-W47',
          total_players: 2,
          entries: [
            { rank: 1, tg_id: 9001, display_name: 'Стальной Мастер', wins: 4, total_margin: 3200, reward_frame: 'beer_gold', is_me: true },
            { rank: 2, tg_id: 9002, display_name: 'Стальной Лис', wins: 2, total_margin: 1400, reward_frame: 'beer_silver', is_me: false },
          ],
          prev_winners: [
            { rank: 1, tg_id: 9001, display_name: 'Стальной Мастер', wins: 5, reward_frame: 'beer_gold' },
          ],
          my_reward: { frame: 'beer_gold', rank: 1, wins: 5, week_key: '2026-W48', earned_week: '2026-W47' },
          me: { rank: 1, tg_id: 9001, display_name: 'Стальной Мастер', wins: 4, total_margin: 3200, is_me: true },
        }),
      };
    }
    if (u.includes('/api/raid/leaderboard')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          category: 1,
          total_players: 1,
          entries: [{
            rank: 1,
            tg_id: 77701,
            history_id: 'rival-run-01',
            display_name: 'Алиса',
            class_id: 'mage',
            difficulty: 1,
            score: 900,
            turn: 22,
            kills: 15,
            won: false,
            seed: 42424242,
            region: 'air',
            class_config: { race: 'Elf', perks: ['Cunning'], flaws: ['Frail'], replacements: ['teleport', null] },
            special_roster: [7, 14, 3, 29],
            challengeable: true,
            beaten_count: 1,
            last_beaten_by: 'Боб',
            beaten_by_me: false,
            is_me: false,
          }],
        }),
      };
    }
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };

  const b = await openMagitech({
    start: false,
    url: 'https://raid.test/lunapark-raid-magitech.html?api=https://api.example.test',
    setup(win) {
      wardrobeClock(win, '2026-12-20T12:00:00Z');
      treeArtFixture(win);
      win.Telegram = { WebApp: { initData: 'user=%7B%22id%22%3A9001%7D&hash=ok', ready() {}, expand() {} } };
      win.fetch = mockFetch;
    },
  });
  try {
    const win = b.dom.window, doc = win.document;
    // 1. Start a normal classic run and save it to verify challenge mode never overwrites normal saves
    b.raid.newGame(11111);
    assert.equal(b.raid.saveRun(), true);
    const savedNormalBefore = JSON.stringify(b.raid.collectLocalActiveRuns());
    assert.ok(JSON.parse(savedNormalBefore).classic, 'normal classic save exists');

    // 2. Open Global Top -> verify Day/Week/All period chips + the challenge button
    doc.querySelector('#history-section').value = 'leaderboard';
    b.raid.openRunHistory();
    await new Promise(r => setTimeout(r, 40));
    const periodBar = doc.querySelector('#lb-period-chips');
    assert.ok(periodBar && !periodBar.hidden, 'Global Top shows Day/Week/All period selector');
    doc.querySelector('[data-lb-period="day"]').click();
    await new Promise(r => setTimeout(r, 30));
    assert.equal(b.raid.getLeaderboardPeriod(), 'day');
    assert.ok(apiCalls.some(c => c.url.includes('/api/raid/leaderboard') && c.url.includes('period=day')), 'Day chip queries period=day');
    doc.querySelector('[data-lb-period="week"]').click();
    await new Promise(r => setTimeout(r, 30));
    assert.equal(b.raid.getLeaderboardPeriod(), 'week');
    assert.ok(apiCalls.some(c => c.url.includes('/api/raid/leaderboard') && c.url.includes('period=week')), 'Week chip queries period=week');
    doc.querySelector('[data-lb-period="all"]').click();
    await new Promise(r => setTimeout(r, 30));
    assert.equal(b.raid.getLeaderboardPeriod(), 'all');

    const beerBtn = doc.querySelector('.lb-beer-btn');
    assert.ok(beerBtn, 'eligible rival row renders the challenge button');
    assert.equal(beerBtn.textContent, 'Лучше!');
    assert.doesNotMatch(doc.querySelector('#history-body').textContent, /🍺|🍻/);
    assert.ok(doc.querySelector('.hr-tag-beer'), 'beaten rival row shows beaten tag');
    beerBtn.click();

    // Verify rented locked mech, exact region, exact seed, HUD target bar, and 1-to-1 special_roster replay
    assert.equal(b.raid.state.classId, 'mage', 'locked target mech is rented for challenge');
    assert.equal(b.raid.state.seed, 42424242, 'exact rival seed applied');
    assert.equal(b.raid.state.beerChallenge?.targetTgId, 77701);
    assert.equal(doc.documentElement.dataset.raidRegion, 'air', 'exact rival plane applied');
    const hudBar = doc.querySelector('#beer-hud-bar');
    assert.ok(hudBar && !hudBar.hidden, 'battle HUD shows Beer Challenge target bar');
    const spawned = Array.from({ length: 2 }, () => b.raid.makeSkull(false, true).type);
    assert.deepEqual(spawned, [7, 14], 'special_roster replays first 2 entries 1-to-1 in Beer Challenge');

    // Beer Challenge saves in its own isolated 'beer' slot while normal classic save remains completely untouched
    b.raid.state.turn = 17;
    assert.equal(b.raid.saveRun(), true, 'saveRun saves Beer Challenge into dedicated beer slot');
    const savedDuringBeer = b.raid.collectLocalActiveRuns();
    const classicBefore = JSON.parse(savedNormalBefore).classic;
    assert.equal(savedDuringBeer.classic?.history_id, classicBefore.history_id, 'normal classic save history_id untouched');
    assert.equal(JSON.parse(savedDuringBeer.classic.raw).state.seed, 11111, 'normal classic save seed untouched');
    assert.equal(savedDuringBeer.beer?.status, 'active', 'dedicated beer active save slot recorded');
    assert.equal(savedDuringBeer.beer?.turn, 17, 'beer slot stores challenge turn');

    // Garage shows a separate challenge resume card alongside Classic; switching Classic -> Beer restores exact state & roster index
    b.raid.showClassPicker();
    assert.ok(doc.querySelector('[data-resume-mode="beer"]'), 'Garage resume bar renders dedicated challenge card');
    assert.match(doc.querySelector('[data-resume-mode="beer"] .resume-mode-caption').textContent, /◎ Вызов/);
    assert.ok(doc.querySelector('[data-resume-mode="classic"]'), 'Garage resume bar keeps normal classic card');
    assert.equal(b.raid.resumeSavedRun('classic'), true, 'resuming normal classic works independently');
    assert.equal(b.raid.state.beerChallenge, undefined, 'classic run has no beerChallenge attached');
    assert.equal(b.raid.resumeSavedRun('beer'), true, 'resuming Beer Challenge from beer slot succeeds');
    assert.equal(b.raid.state.beerChallenge?.targetTgId, 77701, 'resumed Beer Challenge keeps rival target');
    assert.equal(b.raid.state.classId, 'mage', 'resumed Beer Challenge keeps rented mech');
    assert.equal(b.raid.state.turn, 17, 'resumed Beer Challenge restores exact turn');
    assert.equal(doc.documentElement.dataset.raidRegion, 'air', 'resumed Beer Challenge restores rival plane');
    const spawnedAfterResume = Array.from({ length: 2 }, () => b.raid.makeSkull(false, true).type);
    assert.deepEqual(spawnedAfterResume, [3, 29], 'special_roster continues from exact saved index after resume');

    // Pause restart preserves Beer Challenge
    doc.querySelector('#menu-restart').click();
    assert.ok(doc.querySelector('#restart-modal.show'));
    doc.querySelector('#restart-confirm').click();
    assert.equal(b.raid.state.beerChallenge?.targetHistoryId, 'rival-run-01');
    assert.equal(b.raid.state.seed, 42424242);

    // 3. Beat target score and submit challenge -> hits /api/raid/challenges/submit, NEVER /api/raid/runs
    b.raid.state.hero.xpLevelCum = 1200;
    b.raid.state.goldEarned = 300;
    b.raid.state.upgradeEarned = 200;
    const subRes = await b.raid.submitBeerChallengeResult(b.raid.state);
    assert.equal(subRes.ok, true);
    assert.equal(subRes.beaten, true);
    assert.ok(apiCalls.some(c => c.url.includes('/api/raid/challenges/submit') && c.body?.target_tg_id === 77701));
    assert.equal(apiCalls.some(c => c.url.includes('/api/raid/runs')), false, 'challenge run never posts to /api/raid/runs');

    // 4. Weekly reward combat frame + Garage notice banner + dismiss ack
    b.raid.ingestBeerServerExtras({
      beer_reward: { frame: 'beer_gold', rank: 1, wins: 5, week_key: '2026-W48', earned_week: '2026-W47' },
      challenge_notices: [{ id: 'ch-1', challenger_name: 'Боб', challenger_score: 2500, target_score: 1800, margin: 700 }],
    });
    assert.equal(doc.documentElement.dataset.beerFrame, 'beer_gold', 'gold weekly combat frame applied to html');
    assert.equal(b.raid.toggleBeerFrameEnabled(), false);
    assert.equal(doc.documentElement.dataset.beerFrame, undefined, 'toggling frame off clears data-beer-frame');
    assert.equal(b.raid.toggleBeerFrameEnabled(), true);
    assert.equal(doc.documentElement.dataset.beerFrame, 'beer_gold', 'toggling frame back on restores beer_gold');

    const notice = doc.querySelector('#garage-beer-notice');
    assert.equal(notice.hidden, false, 'Garage beaten notice banner is visible');
    assert.equal(notice.querySelector('.beer-notice-ico').textContent, '◎');
    assert.doesNotMatch(notice.textContent, /🍺|🍻/);
    notice.querySelector('.beer-notice-dismiss').click();
    await new Promise(r => setTimeout(r, 30));
    assert.equal(notice.hidden, true, 'dismissing notice hides banner');
    assert.ok(apiCalls.some(c => c.url.includes('/api/raid/challenges/ack')), 'dismiss sends /api/raid/challenges/ack');

    // 5. Weekly Challenges tab renders Old Man's pitch, champions, reward toggle, and ranking rows
    seedFestiveEvent(b, { hats: ['adventurer'] });
    b.raid.openBeerChallengesTab();
    await new Promise(r => setTimeout(r, 40));
    assert.ok(doc.querySelector('.beer-ded-pitch'), 'challenges tab shows Old Man portrait pitch');
    const beerAvatar = doc.querySelector('.beer-ded-avatar');
    assert.match(beerAvatar.getAttribute('src'), /mercenary_festive\.webp\?v=/, 'the earned hat appears on the Beer tab');
    b.raid.setShowFestiveGear(false);
    assert.match(beerAvatar.getAttribute('src'), /mercenary_portrait\.webp$/, 'hiding festive gear restores the Beer portrait');
    b.raid.setShowFestiveGear(true);
    assert.match(beerAvatar.getAttribute('src'), /mercenary_festive\.webp\?v=/);
    assert.ok(doc.querySelector('.beer-reward-card.beer_gold'), 'challenges tab shows weekly reward card');
    assert.ok(doc.querySelector('.beer-prev-champs'), 'challenges tab shows previous week Top-3 champions');
    assert.match(doc.querySelector('.beer-prev-champs').textContent, /#1 Стальной Мастер/);
    const frameToggle = doc.querySelector('.beer-frame-toggle-btn');
    frameToggle.click();
    assert.equal(doc.documentElement.dataset.beerFrame, undefined, 'the player-facing toggle hides the award');
    assert.match(frameToggle.textContent, /Выкл/);
    frameToggle.click();
    assert.equal(doc.documentElement.dataset.beerFrame, 'beer_gold', 'the same toggle restores the saved award');
    assert.match(frameToggle.textContent, /Вкл/);
    assert.equal(doc.querySelectorAll('.beer-lb-row').length, 2, 'challenges tab renders weekly entries');
    assert.match(doc.querySelector('.beer-intro-card').textContent, /«Подержи моё пиво»/);
    assert.match(doc.querySelector('.beer-reward-card').textContent, /Золотая рамка вызовов/);
    assert.match(doc.querySelector('.lb-me-banner').textContent, /4\s*побито/);
    assert.doesNotMatch(doc.querySelector('#history-body').textContent, /🍺|🍻|пивная рамка/i);
    assert.match(doc.querySelector('#history-rules-box').textContent, /Подержи моё пиво/);
    assert.ok(doc.querySelector('#history-head-icon svg'), 'the Challenges header has a rivalry icon');
    assert.equal(doc.querySelector('[data-history-section="challenges"] svg path').getAttribute('d'),
      doc.querySelector('#history-head-icon svg path').getAttribute('d'), 'tab and header share the same crossed-swords icon');
    assert.doesNotMatch(doc.querySelector('#history-head-icon svg path').getAttribute('d'), /M6\.5 9\.5/, 'the old mug silhouette is gone');

    // Switching locale keeps the real mode name but removes drink motifs from
    // the current leaderboard, reward, rules, and Old Man pitch.
    b.raid.setLanguage('en');
    b.raid.openBeerChallengesTab();
    await new Promise(r => setTimeout(r, 40));
    assert.equal(doc.querySelector('#history-title').textContent, 'Challenges', 'English heading stays compact on a narrow screen');
    assert.match(doc.querySelector('.beer-intro-card').textContent, /Hold My Beer/);
    assert.match(doc.querySelector('.beer-reward-card').textContent, /Gold Challenge Frame/);
    assert.match(doc.querySelector('.lb-me-banner').textContent, /4\s*beaten/);
    assert.doesNotMatch(doc.querySelector('#history-body').textContent, /🍺|🍻|beer frame/i);
    assert.match(doc.querySelector('#history-rules-box').textContent, /Hold My Beer/);

    // Exercise the real end-of-run rendering in both languages: one win and
    // one miss keep the rivalry wording in the card, story and action buttons.
    b.raid.closeRunHistory();
    const challenge = { ...b.raid.state.beerChallenge };
    endBuiltRaid(b.raid);
    await until(() => b.raid.state.pendingModal === 'gameover');
    assert.match(doc.querySelector('.gbc-badge').textContent, /RECORD BEATEN!/);
    assert.match(doc.querySelector('#gameover-story-note').textContent, /Outscored/);
    assert.equal(doc.querySelector('#gameover-restart').textContent, 'Retry This Seed');
    assert.doesNotMatch(doc.querySelector('#modal-body').textContent, /🍺|🍻|beer frame|mug/i);
    b.raid.setLanguage('ru');
    b.raid.newGame(challenge.seed, null, challenge);
    endBuiltRaid(b.raid);
    await until(() => b.raid.state.pendingModal === 'gameover');
    assert.match(doc.querySelector('.gbc-badge').textContent, /ВЫЗОВ НЕ ПРОЙДЕН/);
    assert.match(doc.querySelector('#gameover-story-note').textContent, /рекорд пока устоял/i);
    assert.equal(doc.querySelector('#gameover-restart').textContent, 'Повторить этот сид');
    assert.doesNotMatch(doc.querySelector('#modal-body').textContent, /🍺|🍻|кружк|пивн/i);

    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('weekly challenge arch preserves old saved awards and its toggle across reloads', async () => {
  const key = magitechKey('raid:beer:v1');
  const reward = { frame: 'beer_silver', rank: 2, wins: 3, week_key: '2026-W48', earned_week: '2026-W47' };
  let b = await openMagitech({ start: false, saved: { [key]: JSON.stringify({ reward, frameEnabled: true, notices: [] }) } });
  try {
    assert.equal(b.dom.window.document.documentElement.dataset.beerFrame, 'beer_silver', 'old persisted ID is applied on boot');
    assert.deepEqual(JSON.parse(JSON.stringify(b.raid.readBeerLocalState().reward)), reward);
    assert.equal(b.raid.toggleBeerFrameEnabled(), false);
    const savedOff = b.dom.window.localStorage.getItem(key);
    assert.equal(JSON.parse(savedOff).reward.frame, 'beer_silver');
    assert.equal(JSON.parse(savedOff).frameEnabled, false);
    assert.deepEqual(b.errors, []);
    b.dom.window.close();
    b = await openMagitech({ start: false, saved: { [key]: savedOff } });
    assert.equal(b.dom.window.document.documentElement.dataset.beerFrame, undefined, 'disabled award remains hidden on boot');
    assert.equal(b.raid.readBeerLocalState().reward.frame, 'beer_silver', 'disabling does not delete the award');
    assert.equal(b.raid.toggleBeerFrameEnabled(), true);
    assert.equal(b.dom.window.document.documentElement.dataset.beerFrame, 'beer_silver', 'enabling restores the same earned rank');
    const savedOn = b.dom.window.localStorage.getItem(key);
    assert.deepEqual(b.errors, []);
    b.dom.window.close();
    b = await openMagitech({ start: false, saved: { [key]: savedOn } });
    assert.equal(b.dom.window.document.documentElement.dataset.beerFrame, 'beer_silver', 'enabled award survives another boot');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('weekly gold challenge glints follow the real award toggle and motion mode', async () => {
  const b = await openMagitech({ start: false });
  try {
    const doc = b.dom.window.document, root = doc.documentElement;
    const layer = doc.querySelector('.hud-mech-alcove .hud-challenge-sparkles');
    assert.ok(layer, 'glints live inside the mech alcove');
    assert.equal(layer.getAttribute('aria-hidden'), 'true');
    assert.equal(layer.children.length, 3);
    const style = node => b.dom.window.getComputedStyle(node);
    assert.equal(style(layer).position, 'absolute');
    assert.equal(style(layer).pointerEvents, 'none');
    assert.equal(style(layer).display, 'none', 'no award has no glints');
    for (const rank of ['silver', 'bronze', 'gold']) {
      b.raid.ingestBeerServerExtras({ beer_reward: { frame: `beer_${rank}`, rank: { gold: 1, silver: 2, bronze: 3 }[rank] } });
      assert.equal(root.dataset.beerFrame, `beer_${rank}`);
      assert.equal(style(layer).display, rank === 'gold' ? 'block' : 'none', `${rank} uses its intended decoration`);
    }
    assert.equal(style(layer.firstElementChild).pointerEvents, 'none');
    delete root.dataset.raidPerf; // the normal profile has no data-raid-perf attribute
    delete root.dataset.raidIdle;
    assert.match(style(layer.firstElementChild).animation, /challenge-gold-twinkle/, 'normal mode animates only the glints');
    root.dataset.raidIdle = '1';
    assert.equal(style(layer.firstElementChild).animationPlayState, 'paused', 'idle pauses the glints');
    delete root.dataset.raidIdle;
    root.dataset.raidPerf = 'lite';
    assert.equal(style(layer.firstElementChild).animation, 'none', 'lite keeps the visible glints still');
    assert.equal(style(layer).display, 'block');
    assert.equal(b.raid.toggleBeerFrameEnabled(), false);
    assert.equal(style(layer).display, 'none', 'the award toggle hides its glints');
    assert.equal(b.raid.readBeerLocalState().reward.frame, 'beer_gold', 'the earned reward remains saved');
    assert.equal(b.raid.toggleBeerFrameEnabled(), true);
    assert.equal(style(layer).display, 'block', 'the same reward restores its glints');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech Advent frame & weekly beer frame actually paint on elements that exist', async () => {
  // Regression history: the CSS framed `.board-wrap` (no border of its own) and
  // `.hud-mech-btn` (a class that no longer exists), so the frame was invisible.
  // Then it was a stretched overlay, which painted the ornate corners OVER the
  // arena's playable tiles. Now each ring is a nine-slice border on its own
  // surface, and the battle ring is on the bottom panel, not the mech alcove —
  // a ring around the alcove forced the portrait to shrink.
  const cos = {
    unlocked: ['frame_frost', 'frame_bronze_pine'],
    equipped: { snow: '', ribbon: '', frame: 'frame_frost', badge: '', title: '', trail: '' },
  };
  const b = await openMagitech({
    start: false,
    saved: { [magitechKey('raid:cosmetics:v1')]: JSON.stringify(cos) },
    setup(w) { wardrobeClock(w, '2027-02-10T12:00:00Z'); },
  });
  try {
    const doc = b.dom.window.document;
    const root = doc.documentElement;

    // 1. A legacy single frame migrates onto both remaining surfaces.
    assert.equal(root.dataset.cosmeticFrameArena, 'frame_frost', 'legacy frame lands on the arena');
    assert.equal(root.dataset.cosmeticFrameHud, 'frame_frost', 'legacy frame lands on the battle panel');

    // 2. Each surface can be switched and given its own artwork.
    b.raid.setSurfaceFrame('hud', { id: 'frame_bronze_pine' });
    assert.equal(root.dataset.cosmeticFrameHud, 'frame_bronze_pine', 'the battle panel wears its own frame');
    assert.equal(root.dataset.cosmeticFrameArena, 'frame_frost', 'the arena keeps its own frame');
    b.raid.setSurfaceFrame('arena', { on: false });
    assert.equal(root.dataset.cosmeticFrameArena, undefined, 'a surface can be switched off');
    // Serialise first: jsdom objects carry the sandbox realm's prototypes and
    // deepStrictEqual compares prototypes, not just values.
    assert.deepEqual(JSON.parse(JSON.stringify(b.raid.readSurfaceFrames())), {
      arena: { id: 'frame_frost', on: false },
      hud: { id: 'frame_bronze_pine', on: true },
    }, 'per-surface picks survive the switch');

    // The Garage surface is gone: a frame there could not be seen, and an
    // invisible option is worse than no option.
    const framesForCards = b.raid.readSurfaceFrames().cards;
    assert.equal(framesForCards, undefined, 'the Garage is not a frame surface any more');
    assert.equal(b.raid.setSurfaceFrame('cards', { id: 'frame_frost' }), false,
      'picking a frame for the Garage is rejected');

    // 3. Rings are borders, and the battle ring is on the panel.
    // Declarations for a selector may be split across several rules (esbuild
    // merges the shared nine-slice block into one selector list), so collect
    // every rule whose selector list contains it.
    const ringRule = selector => {
      const parts = [];
      let at = BUILT_HTML.indexOf(selector);
      assert.ok(at > -1, `${selector} is present in the built stylesheet`);
      for (; at > -1; at = BUILT_HTML.indexOf(selector, at + 1)) {
        const open = BUILT_HTML.indexOf('{', at);
        const brace = BUILT_HTML.slice(at + selector.length, open);
        if (!/^[^{}]*$/.test(brace)) continue; // selector list continues or no rule
        const head = BUILT_HTML.slice(Math.max(0, at - 400), at);
        const start = Math.max(head.lastIndexOf('}'), head.lastIndexOf(';')) + 1;
        parts.push(BUILT_HTML.slice(open + 1, BUILT_HTML.indexOf('}', open)));
      }
      assert.ok(parts.length, `${selector} has declarations`);
      return parts.join(';');
    };
    const arenaRule = ringRule('html[data-cosmetic-frame-arena] #board');
    assert.match(arenaRule, /border-width:\s*var\(--frame-band-arena\)/, 'arena ring is a real border');
    assert.match(arenaRule, /padding:\s*0/, 'the band is the gutter so no tile sits under the ring');
    assert.match(BUILT_HTML, /border-image-slice: ?24%/, 'corner rosettes map 1:1 onto the corners');
    assert.ok(!BUILT_HTML.includes('#board:after'), 'no pseudo overlay paints over the arena');

    const hudRule = ringRule('html[data-cosmetic-frame-hud] .hud-console');
    assert.match(hudRule, /border-image-source:\s*var\(--frame-art\)/, 'battle ring dresses the bottom panel');
    assert.match(hudRule, /border-width:\s*var\(--frame-band-hud\)/, 'battle ring has its own band');
    assert.ok(!/html\[data-cosmetic-frame-hud\][^{]*\.hud-mech-alcove[^{]*\{[^}]*border-image-source/.test(BUILT_HTML),
      'the battle ring never touches the mech alcove');
    // The portrait keeps its exact pixel size: no ring on the alcove, and the art
    // grows 88% -> 90% to cancel the width the panel ring takes from the grid.
    assert.doesNotMatch(BUILT_HTML, /data-cosmetic-frame[^{]*\.hud-mech-alcove[^{]*\{[^}]*border-image/,
      'the mech alcove carries no frame border');
    assert.match(BUILT_HTML, /html\[data-cosmetic-frame-hud\] \.hud-console \.hud-mech-art\{width:91%;height:91%\}/,
      'the mech art compensates for the narrower grid, so it never shrinks');
    const bandAlcove = /--frame-band-alcove/.test(BUILT_HTML);
    assert.equal(bandAlcove, false, 'the 13px alcove band that cropped the mech is gone');

    // 3b. Garage roster cards carry NO frame, and the Garage is not a frame
    // surface at all: the artwork is a 440px ornate square with a band of ~15%
    // of the side, so on a ~150px mech tile it covered the card and turned to
    // mush. An invisible pick is worse than no pick, so the option is gone.
    assert.doesNotMatch(BUILT_HTML, /data-cosmetic-frame-cards/,
      'the Garage cards are not painted with the large-format artwork');
    assert.doesNotMatch(BUILT_HTML, /mech-garage-mech-button[^{]*\{[^}]*border-image/,
      'the opened mech card never wears a frame');

    // 4. Sparkles: CSS-only, and they yield to lite devices, idle state and reduced motion.
    // The frame used to repaint `background-position` across the whole console
    // on every frame. The breathing opacity loop looks the same and stays on the
    // compositor, which is where a battery fix has to live.
    assert.match(BUILT_HTML, /html\[data-cosmetic-frame-hud\] \.hud-console:after\{[^}]*hud-frame-breathe/,
      'the battle panel carries its breathing glow');
    assert.doesNotMatch(BUILT_HTML, /hud-frame-sparkle/,
      'no per-frame background repaint on the HUD frame');
    assert.match(BUILT_HTML, /html\[data-raid-perf=lite\] \.hud-console:after/, 'sparkles stop on lite devices');
    assert.match(BUILT_HTML, /prefers-reduced-motion:reduce/, 'sparkles respect reduced motion');
    assert.doesNotMatch(BUILT_HTML, /requestAnimationFrame\([^)]*sparkle/i, 'sparkles are not JS-driven');

    // 5. Existing weekly reward IDs select separate artwork and ranks on the
    // alcove only, while the independent arena and battle-panel picks survive.
    assert.match(BUILT_HTML, /html\[data-beer-frame\] \.hud-mech-alcove:before\{[^}]*inset:0;[^}]*pointer-events:none;[^}]*background:var\(--challenge-frame-art\)/,
      'the transparent award arch paints only inside the mech alcove');
    assert.doesNotMatch(BUILT_HTML, /html\[data-beer-frame[^\]]*\] \.hud-mech-zone/,
      'the award does not add a border around the health/name zone');
    assert.equal(doc.querySelector('.hud-mech-alcove').getAttribute('aria-hidden'), 'true', 'decorative rank stays out of screen-reader text');
    for (const [rank, numeral] of [['gold', 'I'], ['silver', 'II'], ['bronze', 'III']]) {
      b.raid.ingestBeerServerExtras({ beer_reward: { frame: `beer_${rank}`, rank: numeral.length, wins: 5, week_key: '2026-W48', earned_week: '2026-W47' } });
      assert.equal(root.dataset.beerFrame, `beer_${rank}`);
      assert.equal(root.dataset.cosmeticFrameHud, 'frame_bronze_pine', 'panel cosmetic is independent');
      assert.equal(root.dataset.cosmeticFrameArena, undefined, 'arena preference remains off');
      assert.ok(BUILT_HTML.includes(`html[data-beer-frame=beer_${rank}] .hud-mech-alcove:after{content:"${numeral}"}`));
      assert.ok(BUILT_HTML.includes(`frame_challenge_${rank}.webp?v=`));
      assert.equal(b.raid.toggleBeerFrameEnabled(), false);
      assert.equal(root.dataset.beerFrame, undefined, 'switching off removes the decoration');
      assert.equal(b.raid.readBeerLocalState().reward.frame, `beer_${rank}`, 'switching off preserves the earned ID');
      assert.equal(root.dataset.cosmeticFrameHud, 'frame_bronze_pine', 'switching off leaves panel cosmetic alone');
      assert.equal(b.raid.toggleBeerFrameEnabled(), true);
      assert.equal(root.dataset.beerFrame, `beer_${rank}`, 'the same earned reward returns');
    }
    b.raid.ingestBeerServerExtras({ beer_reward: { frame: '', rank: 0 } });
    assert.equal(root.dataset.beerFrame, undefined, 'no reward means no arch');
    b.raid.ingestBeerServerExtras({ beer_reward: { frame: 'invalid', rank: 1 } });
    assert.equal(root.dataset.beerFrame, undefined, 'unknown legacy/server values never create a false award');

    // 6. The Wardrobe is compact: tabs and chip rows, no long column of sections.
    // It lists only cosmetics usable right now (owned, arrived, in season):
    // this fixture owns two February-available frames, so Frames is the only
    // tab — the style/profile tabs have nothing usable to show.
    b.raid.openAdventModal('wardrobe');
    assert.equal(doc.querySelectorAll('.wardrobe-tab').length, 1, 'only the Frames tab has usable cosmetics');
    assert.equal(doc.querySelectorAll('.wardrobe-surface').length, 2, 'one frame block per surface');
    assert.equal(doc.querySelectorAll('.wardrobe-surface .wardrobe-toggle-row input').length, 2, 'one switch per surface');
    // Both owned frames plus a "none" chip, on each of the two surfaces.
    const frameChipCount = doc.querySelectorAll('.wardrobe-surface .frame-chip').length;
    assert.equal(frameChipCount, 6, 'two owned frames plus "none" on each surface');
    for (const id of ['frame_frost', 'frame_bronze_pine']) {
      for (const chip of wardrobeChips(doc, id)) {
        assert.equal(chip.disabled, false, `${id} is usable`);
        assert.equal(chip.classList.contains('is-locked'), false, `${id} is not locked`);
        assert.equal(chip.querySelector('.frame-chip-unlock'), null, `${id} needs no unlock hint`);
        assert.ok(chip.querySelector('.frame-chip-name')?.textContent.trim(), `${id} shows its name`);
      }
    }
    // Unowned monthly frames are absent entirely, but their paintable CSS art
    // variables must still ship in the built stylesheet.
    for (const id of ['frame_polaris', 'frame_ice_facet', 'frame_aurora_veil']) {
      assertNoWardrobeChip(doc, id);
      assert.ok(BUILT_HTML.includes(`--frame-art-${id.replace(/^frame_/, '').replace(/_/g, '-')}`),
        `${id} has its CSS art variable in the built stylesheet`);
    }
    assert.equal(doc.querySelectorAll('.wi-swatch').length, 0, 'the old card grid is gone');
    const clickTab = re => [...doc.querySelectorAll('.wardrobe-tab')]
      .find(t => re.test(t.textContent))?.click();
    clickTab(/Рамки/);
    const frameChips = [...doc.querySelectorAll('.frame-chip')];
    assert.equal(frameChips.filter(c => c.dataset.frameId).every(c => c.querySelector('.frame-chip-name')?.textContent.trim()),
      true, 'every frame chip shows its name');
    assert.equal(frameChips.some(c => c.classList.contains('is-locked')), false,
      'unavailable frames are not rendered locked');
    assert.doesNotMatch(doc.querySelector('#advent-body').textContent, /День 0/);

    // Atmosphere is not hidden behind a gear: it sits under the chips.
    assert.equal(doc.querySelectorAll('.wardrobe-gear').length, 0, 'no gear button');
    assert.ok(doc.querySelectorAll('.wardrobe-atmosphere .wardrobe-toggle-row').length >= 1,
      'atmosphere switches are visible under the frames');

    // Tab labels must survive a 320px phone button (≈86px of text after padding).
    const tabLabelWidth = label => [...label].reduce((px, ch) => px + (/[А-Яа-яЁё]/.test(ch) ? 5.9 : 5.4), 0);
    for (const label of [...doc.querySelectorAll('.wardrobe-tab')].map(t => t.textContent.replace(/^[^A-Za-zА-Яа-яЁё]+/, '').trim())) {
      assert.ok(tabLabelWidth(label) <= 86, `tab label "${label}" fits the button`);
    }

    // The style tab is gone with nothing usable in it: no locked trail hints.
    assert.equal([...doc.querySelectorAll('.wardrobe-tab')].some(t => /Дуга|Значки/.test(t.textContent)), false,
      'empty tabs are not rendered');
    assertNoWardrobeChip(doc, 'trail_sparkler');
    const styleText = doc.querySelector('#advent-body')?.textContent || '';
    assert.doesNotMatch(styleText, /Ивент: Ёлка|День 0/);

    // 7. Real clicks must work, not just the API: a chip click that does not
    // paint the frame was the exact bug this test exists for.
    clickTab(/Рамки/);
    const hudSurface = [...doc.querySelectorAll('.wardrobe-surface')].pop();
    const hudChips = [...hudSurface.querySelectorAll('.frame-chip:not(:disabled)')];
    const target = hudChips.find(c => c.dataset.frameId === 'frame_bronze_pine');
    assert.ok(target, 'an unlocked frame chip is clickable');
    target.click();
    assert.equal(root.dataset.cosmeticFrameHud, 'frame_bronze_pine', 'clicking a chip paints that surface immediately');
    // The arena was switched off earlier in this test; the HUD click must not
    // wake it back up or repaint it.
    assert.equal(root.dataset.cosmeticFrameArena, undefined, 'other surfaces are untouched by the click');
    const hudSwitch = hudSurface.querySelector('input[type=checkbox]');
    const hudBefore = root.dataset.cosmeticFrameHud;
    hudSwitch.checked = false;
    hudSwitch.dispatchEvent(new b.dom.window.Event('change', { bubbles: true }));
    assert.equal(root.dataset.cosmeticFrameHud, undefined, 'the switch hides the ring without forgetting the pick');
    assert.equal(JSON.parse(JSON.stringify(b.raid.readSurfaceFrames())).hud.id, hudBefore,
      'the hidden surface remembers its frame');

    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech cloud merge keeps per-surface frame picks from another device', async () => {
  // Regression: `frames` was never part of the merge, so a pick made on one
  // device (arena = frost, hud = pine, hud switched off) came back from the
  // profile sync unused — the second device always showed defaults.
  // A single legacy `frame` still applies to every surface.
  const b = await openMagitech({ start: false });
  try {
    // 1. Empty local state adopts the per-surface picks pushed by the server.
    const changed = b.raid.mergeCloudCosmeticsAndAdvent({
      unlocked: ['frame_frost', 'frame_bronze_pine'],
      equipped: { frames: {
        arena: { id: 'frame_frost', on: true },
        hud: { id: 'frame_bronze_pine', on: false },
      } },
    }, null);
    assert.equal(changed, true, 'adopting remote frames counts as a change');
    assert.deepEqual(JSON.parse(JSON.stringify(b.raid.readSurfaceFrames())), {
      arena: { id: 'frame_frost', on: true },
      hud: { id: 'frame_bronze_pine', on: false },
    }, 'both surfaces arrive with their own frame and on/off state');
    assert.equal(b.dom.window.document.documentElement.dataset.cosmeticFrameArena, 'frame_frost');
    assert.equal(b.dom.window.document.documentElement.dataset.cosmeticFrameHud, undefined,
      'a surface switched off remotely stays off locally');

    // 2. A local choice is never overwritten by the server's copy, while a
    //    surface the pilot never touched still takes the remote frame.
    assert.equal(b.raid.unlockCosmeticId('frame_solstice_crown'), true, 'the crown is unlocked locally');
    assert.equal(b.raid.setSurfaceFrame('arena', { id: 'frame_solstice_crown' }), true, 'arena gets the crown');
    b.raid.mergeCloudCosmeticsAndAdvent({
      unlocked: ['frame_frost', 'frame_bronze_pine'],
      equipped: { frames: { arena: { id: 'frame_frost', on: true }, hud: { id: 'frame_bronze_pine', on: true } } },
    }, null);
    // The HUD already carries a local pick (pine, switched off), so the
    // server's `on: true` for it must not flip the pilot's switch either.
    assert.deepEqual(JSON.parse(JSON.stringify(b.raid.readSurfaceFrames())), {
      arena: { id: 'frame_solstice_crown', on: true },
      hud: { id: 'frame_bronze_pine', on: false },
    }, 'a surface with a local pick keeps both its frame and its on/off switch');

    // 3. A frame that is not unlocked locally cannot be adopted either.
    assert.equal(b.raid.mergeCloudCosmeticsAndAdvent({
      unlocked: ['frame_frost'],
      equipped: { frames: { hud: { id: 'frame_bronze_pine', on: true } } },
    }, null), false, 'a locked remote frame changes nothing');

    // 4. Legacy single `frame` still reaches both surfaces.
    const fresh = await openMagitech({ start: false });
    try {
      fresh.raid.mergeCloudCosmeticsAndAdvent({
        unlocked: ['frame_polar_crystal'],
        equipped: { frame: 'frame_polar_crystal' },
      }, null);
      assert.deepEqual(JSON.parse(JSON.stringify(fresh.raid.readSurfaceFrames())), {
        arena: { id: 'frame_polar_crystal', on: true },
        hud: { id: 'frame_polar_crystal', on: true },
      }, 'an old single-frame save lands on every surface');
    } finally { fresh.dom.window.close(); }
  } finally {
    b.dom.window.close();
  }
});

// A chain surge must pause the same idle tile animations whether the Canvas
// loop was started by the finger trail or by the surge itself. Exercise real
// pointer selection and the generated page with controlled frames/timers.
for (const [host, cores] of [['Android APK', 8], ['mobile WebView', 4]]) {
  for (const mode of ['live', 'off', 'cooled']) test(`magitech surge and finger trail: ${host}, ${mode}`, async () => {
    const b = await mobileRecoveryFixture({ host, cores, canvas: true });
    try {
      const w = b.dom.window, d = w.document, r = b.raid, h = w.__mobilePerf;
      assert.equal(d.documentElement.dataset.raidPerf || 'normal', cores <= 4 ? 'lite' : 'normal');
      const chain = [6, 0, 1, 2, 3, 4, 5, 11, 10, 9, 8, 7, 13, 14, 15, 16, 17, 23];
      const selected = new Set(chain);
      showOrbFixture(b, i => ({ type: selected.has(i) ? 'coin' : 'sword' }));
      w.dispatchEvent(new w.Event('resize'));
      assert.equal(r.unlockCosmeticId('trail_ember_comet', { equip: true, sync: false }), true);
      assert.equal(r.getEquippedTrailConfig().id, 'trail_ember_comet');
      r.setCursorTrailEnabled(mode !== 'off');
      const board = d.querySelector('#board'), sword = orbAt(b, 35).querySelector('.weapon-art');
      const cell = i => d.querySelector(`.cell[data-idx="${i}"]`);
      const point = i => ({ clientX: 40 + (i % 6) * 60, clientY: 40 + Math.floor(i / 6) * 60, pointerType: 'touch' });
      d.elementFromPoint = () => cell(chain[0]);
      raidPointer(w, cell(chain[0]), 'pointerdown', 1, point(chain[0]));
      for (const i of chain.slice(1)) {
        d.elementFromPoint = () => cell(i);
        raidPointer(w, w, 'pointermove', 1, point(i));
        h.run(1, 16);
      }
      assert.deepEqual(Array.from(r.state.selected), chain);
      const fx = r.getBoardFxState();
      if (mode === 'cooled') h.run(55, 16); // No movement long enough for the trail to finish.
      assert.equal(!!fx.raf, mode === 'live', 'only a live trail has an existing FX frame');
      assert.equal(board.classList.contains('board-animating'), false);
      assert.notEqual(w.getComputedStyle(sword).animationPlayState, 'paused');
      const trail = JSON.stringify([fx.trailPts, fx.trailSparks, fx.trailColors, fx.trailStyle]);
      const frame = fx.raf;
      const before = JSON.stringify([r.state.board, r.state.hero, r.state.rngSeeds, r.state.turn]);
      const gold = r.state.hero.gold;
      raidPointer(w, w, 'pointerup', 1, point(chain.at(-1)));
      assert.equal(r.state.resolving, true);
      assert.equal(JSON.stringify([r.state.board, r.state.hero, r.state.rngSeeds, r.state.turn]), before);
      assert.equal(JSON.stringify([fx.trailPts, fx.trailSparks, fx.trailColors, fx.trailStyle]), trail,
        'releasing never shortens or changes the finger trail');
      assert.equal(fx.trailActive, false);
      if (mode === 'live') {
        assert.equal(fx.raf, frame, 'the existing finger-trail frame is reused');
        assert.ok(fx.trailSparks.length > 0); assert.equal(fx.trailStyle, 'ember');
      }
      const surge = fx.items.find(item => item.kind === 'surge');
      assert.ok(surge); assert.equal(surge.dur, 405); assert.equal(surge.pts.length, chain.length);
      assert.equal(board.classList.contains('board-animating'), true,
        'idle tile animations pause as soon as the surge is queued');
      assert.equal(w.getComputedStyle(sword).animationPlayState, 'paused');
      h.run(25, 16); h.advance(19);
      assert.equal(r.state.hero.gold, gold, 'settlement still waits for the original 420ms');
      assert.equal(board.classList.contains('board-animating'), true);
      h.advance(1);
      assert.equal(r.state.hero.gold, gold + 44, 'the seeded 18-coin chain keeps its existing reward');
      const bursts = Array.from(fx.items).filter(item => item.kind === 'burst').sort((a, z) => a.start - z.start);
      assert.equal(bursts.length, chain.length);
      assert.deepEqual(bursts.map(item => item.start - bursts[0].start), chain.map((_, i) => i * 36));
      assert.ok(bursts.every(item => item.dur === 300));
      h.run(230, 16);
      assert.equal(r.state.turn, 1); assert.equal(r.state.resolving, false);
      assert.equal(d.querySelectorAll('.orb-burst, [data-motion]').length, 0);
      assert.equal(fx.items.length, 0); assert.equal(fx.raf, 0);
      assert.equal(fx.trailPts.length, 0); assert.equal(fx.trailSparks.length, 0);
      assert.equal(board.classList.contains('board-animating'), false, 'idle motion resumes after effects end');
      assert.deepEqual(b.errors, []);
    } finally { b.dom.window.close(); }
  });
}

test('magitech long chain: reuse measured geometry through drag, surge, bursts and refill', async () => {
  const b = await mobileRecoveryFixture({ canvas: true });
  try {
    const w = b.dom.window, d = w.document, r = b.raid, h = w.__mobilePerf;
    wardrobeClock(w, '2026-12-06T12:00:00Z');
    showOrbFixture(b, () => ({ type: 'sword' }));
    w.dispatchEvent(new w.Event('resize'));
    w.localStorage.setItem(magitechKey('raid:cosmetics:v1'), JSON.stringify({
      unlocked: ['ribbon_aurora', 'frame_frost', 'badge_snowflake', 'title_garland_keeper', 'snow_garage'],
      equipped: { ribbon: 'ribbon_aurora', frame: 'frame_frost', badge: 'badge_snowflake', title: 'title_garland_keeper', snow: true },
    }));
    let reads = 0, geometryReads = 0;
    const originalGet = w.Storage.prototype.getItem;
    w.Storage.prototype.getItem = function (key) {
      if (String(key).endsWith('cosmetics:v1')) reads++;
      return originalGet.call(this, key);
    };
    const originalRect = w.Element.prototype.getBoundingClientRect;
    w.Element.prototype.getBoundingClientRect = function () {
      if (this.id === 'board' || this.matches('.cell')) geometryReads++;
      return originalRect.call(this);
    };
    const chain = Array.from({ length: 24 }, (_, i) => Math.floor(i / 6) * 6 + (Math.floor(i / 6) % 2 ? 5 - i % 6 : i % 6));
    const cell = i => d.querySelector(`.cell[data-idx="${i}"]`);
    const point = i => ({ clientX: 40 + (i % 6) * 60, clientY: 40 + Math.floor(i / 6) * 60, pointerType: 'touch' });
    const pointer = (target, type, idx) => raidPointer(w, target, type, 1, point(idx));
    d.elementFromPoint = () => cell(0); pointer(cell(0), 'pointerdown', 0);
    reads = 0; geometryReads = 0;
    for (const idx of chain.slice(1)) { d.elementFromPoint = () => cell(idx); pointer(w, 'pointermove', idx); }
    assert.deepEqual(Array.from(r.state.selected), chain, 'the normal input path still selects every tile');
    assert.ok(geometryReads <= 2, `no repeated board/cell layout queries while adding a chain (got ${geometryReads})`);
    assert.ok(reads <= chain.length * 3, `seasonal cosmetics are not reloaded twice per effect (got ${reads})`);
    const expected = chain.map(i => ({ x: 30 + i % 6 * 60, y: 30 + Math.floor(i / 6) * 60 }));
    const expectedPath = expected.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
    assert.equal(d.querySelector('#chain-line .line').getAttribute('d'), expectedPath, 'the arc keeps the exact cell centres');
    assert.equal(r.getBoardFxState().trailStyle, 'default', 'the finger trail remains enabled and unchanged');
    geometryReads = 0;
    pointer(w, 'pointerup', chain.at(-1));
    assert.ok(geometryReads <= 2, `the surge reuses the same centres after release (got ${geometryReads})`);
    const surge = r.getBoardFxState().items.find(item => item.kind === 'surge');
    assert.deepEqual(JSON.parse(JSON.stringify(surge.pts)), expected, 'the explosion travels through the same centres');
    h.run(45, 16);
    assert.ok(d.querySelectorAll('.orb-burst, [data-motion]').length > 0, 'long-chain bursts and falling tiles still animate');
    h.run(220, 16);
    assert.equal(r.state.turn, 1); assert.equal(r.state.resolving, false);
    assert.equal(d.querySelectorAll('.cell > .raid-orb').length, 36);
    assert.equal(d.querySelectorAll('.orb-burst, [data-motion]').length, 0);
    assert.equal(r.getBoardFxState().items.length, 0); assert.equal(r.getBoardFxState().raf, 0);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech long chain: geometry refreshes after resize, backtracking, cancellation and a new gesture', async () => {
  const b = await mobileRecoveryFixture({ canvas: true });
  try {
    const w = b.dom.window, d = w.document, r = b.raid, h = w.__mobilePerf;
    showOrbFixture(b, () => ({ type: 'sword' })); w.dispatchEvent(new w.Event('resize'));
    let scale = 1, originX = 20, originY = 30, geometryReads = 0;
    const originalRect = w.Element.prototype.getBoundingClientRect;
    w.Element.prototype.getBoundingClientRect = function () {
      const rect = originalRect.call(this);
      if (this.id !== 'board' && !this.matches('.cell')) return rect;
      geometryReads++;
      const x = originX + (rect.left - 10) * scale, y = originY + (rect.top - 10) * scale;
      const width = rect.width * scale, height = rect.height * scale;
      return { x, y, left: x, top: y, width, height, right: x + width, bottom: y + height };
    };
    const cell = i => d.querySelector(`.cell[data-idx="${i}"]`);
    const pointer = (target, type, idx, id = 1) => {
      const rect = cell(idx).getBoundingClientRect();
      raidPointer(w, target, type, id, { pointerType: 'touch', clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 });
    };
    const lastPoint = () => r.getBoardFxState().trailPts.at(-1);
    d.elementFromPoint = () => cell(0); pointer(cell(0), 'pointerdown', 0);
    d.elementFromPoint = () => cell(1); pointer(w, 'pointermove', 1);
    assert.equal(d.querySelector('#chain-line .line').getAttribute('d'), 'M30.0 30.0 L90.0 30.0');
    scale = 1.5;
    w.dispatchEvent(new w.Event('resize')); // The existing live gesture is not cancelled.
    d.elementFromPoint = () => cell(2); pointer(w, 'pointermove', 2);
    assert.deepEqual(Array.from(r.state.selected), [0, 1, 2]);
    assert.equal(d.querySelector('#chain-line .line').getAttribute('d'), 'M45.0 45.0 L135.0 45.0 L225.0 45.0');
    assert.equal(lastPoint().x, 225); assert.equal(lastPoint().y, 45, 'the trail uses the resized board coordinates');
    geometryReads = 0;
    d.elementFromPoint = () => cell(1); pointer(w, 'pointermove', 1);
    assert.ok(geometryReads <= 2, 'the resize is measured once, not again on every cell');
    assert.deepEqual(Array.from(r.state.selected), [0, 1], 'backtracking still removes the tail');
    assert.equal(d.querySelector('#chain-line .line').getAttribute('d'), 'M45.0 45.0 L135.0 45.0');
    originX = 80; originY = 130;
    d.dispatchEvent(new w.Event('scroll')); // Board moves relative to the viewport without resizing.
    d.elementFromPoint = () => cell(2); pointer(w, 'pointermove', 2);
    assert.equal(lastPoint().x, 225); assert.equal(lastPoint().y, 45, 'the trail follows the scrolled board');
    pointer(w, 'pointercancel', 2, 2); assert.deepEqual(Array.from(r.state.selected), [0, 1, 2], 'another pointer cannot cancel this gesture');
    pointer(w, 'pointercancel', 2); assert.deepEqual(Array.from(r.state.selected), []);
    scale = 2; // No resize event: the new pointerdown must still take a fresh snapshot.
    d.elementFromPoint = () => cell(0); pointer(cell(0), 'pointerdown', 0);
    d.elementFromPoint = () => cell(1); pointer(w, 'pointermove', 1);
    d.elementFromPoint = () => cell(2); pointer(w, 'pointermove', 2);
    assert.equal(d.querySelector('#chain-line .line').getAttribute('d'), 'M60.0 60.0 L180.0 60.0 L300.0 60.0');
    scale = 1.25; w.dispatchEvent(new w.Event('resize'));
    pointer(w, 'pointerup', 2); // A resize right before release must refresh the surge too.
    const surge = r.getBoardFxState().items.find(item => item.kind === 'surge');
    assert.deepEqual(JSON.parse(JSON.stringify(surge.pts)), [{ x: 37.5, y: 37.5 }, { x: 112.5, y: 37.5 }, { x: 187.5, y: 37.5 }]);
    h.run(260, 16);
    assert.equal(r.state.turn, 1); assert.equal(r.state.resolving, false);
    assert.equal(r.getBoardFxState().raf, 0); assert.equal(r.getBoardFxState().trailPts.length, 0);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech long chain: trusted drag hit-testing follows viewport, scroll, observed size and board re-render', async () => {
  const b = await openMagitech({ start: false, setup(w) {
    w.RaidAndroid = {};
    orbAnimationHarness(w); mobilePerfHarness(w, { canvas: true, clock: true });
    // jsdom-created events cannot be isTrusted. Capture the real registered
    // handler and call it with trusted coordinates to exercise the same branch.
    const add = w.addEventListener;
    w.addEventListener = function (type, listener, options) {
      if (type === 'pointermove' && listener.name === 'onPointerMove') w.__trustedDragMove = listener;
      return add.call(this, type, listener, options);
    };
    w.visualViewport = new w.EventTarget();
    w.ResizeObserver = class {
      constructor(callback) { this.callback = callback; }
      observe(node) { if (node.id === 'board') w.__observedBoardResize = () => this.callback([{ target: node }]); }
      disconnect() {}
    };
  } });
  try {
    const w = b.dom.window, d = w.document, r = b.raid;
    d.querySelector('.picker-card-btn:not(.locked)').click(); r.newGame(2718); d.querySelector('#guide-close')?.click();
    showOrbFixture(b, () => ({ type: 'sword' })); w.dispatchEvent(new w.Event('resize'));
    let scale = 1, x0 = 20, y0 = 30;
    const rect = w.Element.prototype.getBoundingClientRect;
    w.Element.prototype.getBoundingClientRect = function () {
      const old = rect.call(this);
      if (this.id !== 'board' && !this.matches('.cell')) return old;
      const left = x0 + (old.left - 10) * scale, top = y0 + (old.top - 10) * scale;
      const width = old.width * scale, height = old.height * scale;
      return { x: left, y: top, left, top, width, height, right: left + width, bottom: top + height };
    };
    const cell = i => d.querySelector(`.cell[data-idx="${i}"]`);
    const point = i => {
      const r = cell(i).getBoundingClientRect();
      return { pointerId: 1, pointerType: 'touch', isTrusted: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
    };
    const start = point(0); delete start.isTrusted;
    raidPointer(w, cell(0), 'pointerdown', 1, start);
    assert.equal(typeof w.__trustedDragMove, 'function'); assert.equal(typeof w.__observedBoardResize, 'function');
    const move = i => w.__trustedDragMove(point(i));
    move(1); assert.deepEqual(Array.from(r.state.selected), [0, 1]);
    scale = 1.5; w.visualViewport.dispatchEvent(new w.Event('resize')); move(2);
    assert.deepEqual(Array.from(r.state.selected), [0, 1, 2], 'visual viewport change refreshes trusted coordinates');
    x0 = 120; y0 = 130; d.querySelector('.shell').dispatchEvent(new w.Event('scroll')); move(3);
    assert.deepEqual(Array.from(r.state.selected), [0, 1, 2, 3], 'a scrolling ancestor refreshes trusted coordinates');
    scale = 2; w.__observedBoardResize(); move(4);
    assert.deepEqual(Array.from(r.state.selected), [0, 1, 2, 3, 4], 'a board resize without a window event is observed');
    scale = 1.25; r.renderBoard(); move(5);
    assert.deepEqual(Array.from(r.state.selected), [0, 1, 2, 3, 4, 5], 'a re-render refreshes the cached snapshot');
    assert.equal(r.getBoardFxState().trailPts.at(-1).x, 412.5, 'the finger trail uses the refreshed board rectangle');
    const end = point(5); delete end.isTrusted;
    raidPointer(w, w, 'pointerup', 1, end);
    const surge = r.getBoardFxState().items.find(item => item.kind === 'surge');
    assert.deepEqual(JSON.parse(JSON.stringify(surge.pts)), [37.5, 112.5, 187.5, 262.5, 337.5, 412.5].map(x => ({ x, y: 37.5 })));
    w.__mobilePerf.run(260, 16); assert.equal(r.state.turn, 1); assert.equal(r.state.resolving, false);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

for (const input of ['pointer gesture', 'direct game API']) test(`magitech long chain: reduced-motion centres survive ${input}`, async () => {
  const b = await orbFixture({ reduced: true });
  try {
    const w = b.dom.window, d = w.document, r = b.raid;
    showOrbFixture(b, () => ({ type: 'sword' })); w.dispatchEvent(new w.Event('resize'));
    if (input === 'pointer gesture') {
      const cell = i => d.querySelector(`.cell[data-idx="${i}"]`);
      const pointer = (target, type, idx) => raidPointer(w, target, type, 1, { pointerType: 'touch', clientX: 40 + idx * 60, clientY: 40 });
      d.elementFromPoint = () => cell(0); pointer(cell(0), 'pointerdown', 0);
      for (const i of [1, 2]) { d.elementFromPoint = () => cell(i); pointer(w, 'pointermove', i); }
      pointer(w, 'pointerup', 2);
    } else {
      [0, 1, 2].forEach(i => r.tryExtendChain(i)); r.resolveChain();
    }
    assert.equal(d.querySelector('.reduced-chain-hint path')?.getAttribute('d'), 'M30.0 30.0 L90.0 30.0 L150.0 30.0');
    assert.equal(d.querySelectorAll('.orb-burst,[data-motion]').length, 0);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech long chain: combat cosmetics follow UTC, edits and Telegram account changes immediately', async () => {
  const sdk = localAccountSDK(71010);
  let clock = Date.parse('2027-03-04T23:59:59Z');
  const cos = { unlocked: ['ribbon_aurora', 'ribbon_frost', 'trail_sparkler'], equipped: { ribbon: 'ribbon_aurora' } };
  const b = await openMagitech({
    start: false, url: testerRaidUrl,
    saved: { [magitechAccountKey(71010, 'raid:cosmetics:v1')]: JSON.stringify(cos) },
    setup(w) {
      w.Telegram = { WebApp: sdk };
      const RealDate = w.Date;
      w.Date = class extends RealDate {
        constructor(...args) { super(...(args.length ? args : [clock])); }
        static now() { return clock; }
      };
      mobilePerfHarness(w, { canvas: true, clock: true }); orbAnimationHarness(w);
    },
  });
  try {
    const w = b.dom.window, d = w.document, r = b.raid;
    d.querySelector('.picker-card-btn:not(.locked)').click(); r.newGame(2718); d.querySelector('#guide-close')?.click();
    showOrbFixture(b, () => ({ type: 'sword' })); w.dispatchEvent(new w.Event('resize'));
    const cell = i => d.querySelector(`.cell[data-idx="${i}"]`);
    const pointer = (target, type, x) => raidPointer(w, target, type, 1, { pointerType: 'touch', clientX: x, clientY: 40 });
    d.elementFromPoint = () => cell(0); pointer(cell(0), 'pointerdown', 40);
    const fx = r.getBoardFxState(), aurora = JSON.stringify(r.getEquippedRibbonPalette());
    assert.notEqual(aurora, 'null'); assert.equal(JSON.stringify(fx.trailColors), aurora);
    const copy = r.readCosmeticsState(); copy.equipped.ribbon = ''; copy.unlocked.length = 0;
    assert.equal(JSON.stringify(r.getEquippedRibbonPalette()), aurora, 'public snapshots cannot mutate the internal cache');
    clock = Date.parse('2027-03-05T00:00:00Z'); pointer(w, 'pointermove', 45);
    assert.equal(r.getEquippedRibbonPalette(), null, 'winter ribbon becomes inactive exactly after the transition');
    assert.deepEqual(JSON.parse(JSON.stringify(fx.trailColors)), [[118, 238, 255], [172, 216, 255], [255, 214, 122], [210, 146, 255]],
      'without an equipped ribbon, the default trail still follows the sword palette');
    assert.equal(fx.trailStyle, 'default');
    assert.equal(r.readCosmeticsState().equipped.ribbon, 'ribbon_aurora', 'the owned choice is not deleted');
    clock = Date.parse('2027-12-01T00:00:00Z'); pointer(w, 'pointermove', 50);
    assert.equal(JSON.stringify(fx.trailColors), aurora, 'the ribbon returns in its next release month');
    assert.equal(r.equipCosmetic('trail', 'trail_sparkler'), true); pointer(w, 'pointermove', 55);
    assert.equal(fx.trailStyle, 'sparkler', 'a newly equipped event trail applies during the gesture');
    assert.equal(r.equipCosmetic('trail', ''), true); pointer(w, 'pointermove', 60);
    assert.equal(fx.trailStyle, 'default'); assert.equal(JSON.stringify(fx.trailColors), aurora);
    r.mergeCloudCosmeticsAndAdvent({ unlocked: ['trail_sparkler'], equipped: { trail: 'trail_sparkler' } }, null);
    pointer(w, 'pointermove', 65);
    assert.equal(fx.trailStyle, 'sparkler', 'a cloud merge takes effect without reloading the game');
    assert.equal(r.equipCosmetic('trail', ''), true);
    const key = magitechAccountKey(71010, 'raid:cosmetics:v1');
    const external = JSON.parse(w.localStorage.getItem(key));
    external.equipped.ribbon = 'ribbon_frost'; w.localStorage.setItem(key, JSON.stringify(external));
    w.dispatchEvent(new w.StorageEvent('storage', { key, storageArea: w.localStorage }));
    pointer(w, 'pointermove', 70);
    const frost = JSON.stringify(r.getEquippedRibbonPalette());
    assert.notEqual(frost, aurora); assert.equal(JSON.stringify(fx.trailColors), frost, 'another tab updates the active trail');
    external.equipped.ribbon = 'ribbon_aurora'; w.localStorage.setItem(key, JSON.stringify(external));
    pointer(w, 'pointermove', 75); assert.equal(JSON.stringify(fx.trailColors), aurora);
    w.localStorage.setItem(key, '{broken'); pointer(w, 'pointermove', 80);
    assert.equal(r.getEquippedRibbonPalette(), null, 'a corrupt external update cannot reuse an old cached choice');
    w.localStorage.setItem(key, JSON.stringify(external)); pointer(w, 'pointermove', 85);
    assert.equal(JSON.stringify(fx.trailColors), aurora);
    sdk.initDataUnsafe.user.id = 71011; pointer(w, 'pointermove', 90);
    assert.equal(r.getEquippedRibbonPalette(), null, 'a changed Telegram identity cannot reuse the first account');
    assert.notEqual(JSON.stringify(fx.trailColors), aurora);
    sdk.initDataUnsafe.user.id = 71010; pointer(w, 'pointermove', 95);
    assert.equal(JSON.stringify(fx.trailColors), aurora, 'returning to the owner restores their choice');
    clock = Date.parse('2027-03-04T23:59:59Z');
    assert.equal(r.chooseAdventSouvenir('ribbon_aurora').ok, true);
    clock = Date.parse('2027-03-05T00:00:00Z'); pointer(w, 'pointermove', 100);
    assert.equal(JSON.stringify(r.getEquippedRibbonPalette()), aurora, 'a chosen keepsake remains available outside its season');
    assert.equal(JSON.stringify(fx.trailColors), aurora, 'the keepsake also colours the live trail');
    pointer(w, 'pointercancel', 100);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech release #98: live finger trail toggle sync, event-ready trail cosmetics wardrobe & canvas trail state', async () => {
  // Pin the real calendar to the tree season: wardrobe visibility follows the
  // in-game date, so an unpinned run would flip with the day it happens on.
  const b = await openMagitech({ setup(w) { wardrobeClock(w, '2026-12-06T12:00:00Z'); } });
  try {
    const doc = b.dom.window.document;
    const toggles = [...doc.querySelectorAll('[data-raid-trail-toggle]')];
    assert.equal(toggles.length, 3, 'three synced finger trail toggles in DOM');
    assert.equal(b.raid.getCursorTrailEnabled(), true, 'finger trail enabled by default');
    assert.equal(doc.documentElement.getAttribute('data-raid-trail'), 'on');
    assert.ok(toggles.every(t => t.checked === true));

    // Toggle off & verify sync + suppression of trail points
    assert.equal(b.raid.setCursorTrailEnabled(false), false);
    assert.equal(doc.documentElement.getAttribute('data-raid-trail'), 'off');
    assert.ok(toggles.every(t => t.checked === false));
    const rect = { left: 10, top: 20, width: 300, height: 300 };
    assert.equal(b.raid.pushCursorTrailPoint(120, 140, rect, { burst: true }), false, 'disabled trail ignores points');
    assert.equal(b.raid.getBoardFxState().trailPts.length, 0);

    // Toggle back on via DOM change event
    toggles[0].checked = true;
    toggles[0].dispatchEvent(new b.dom.window.Event('change', { bubbles: true }));
    assert.equal(b.raid.getCursorTrailEnabled(), true);
    assert.ok(toggles.every(t => t.checked === true));

    // Default style resolves cleanly and records trail points + sparks
    assert.equal(b.raid.resolveCursorTrailStyle().style, 'default');
    assert.equal(b.raid.pushCursorTrailPoint(120, 140, rect, { burst: true }), true);
    assert.equal(b.raid.pushCursorTrailPoint(165, 185, rect), true);
    assert.equal(b.raid.emitCursorTrailTileBurst(7, rect), true);
    const fx = b.raid.getBoardFxState();
    assert.equal(fx.trailActive, true);
    assert.equal(fx.trailPts.length, 2);
    assert.ok(fx.trailSparks.length >= 4, 'burst emits trail sparks');
    b.raid.endCursorTrail();
    assert.equal(fx.trailActive, false);

    // A fresh player owns nothing usable, so the Wardrobe shows no tabs and
    // no chips at all — unavailable cosmetics are absent, not greyed hints.
    b.raid.openAdventModal('wardrobe');
    assert.equal(doc.querySelectorAll('.wardrobe-tab').length, 0, 'no usable cosmetics, no tabs');
    const emptyBodyText = doc.querySelector('#advent-body')?.textContent || '';
    assert.doesNotMatch(emptyBodyText, /След от пальца в бою|День 0/, 'no locked trail section is rendered');
    assertNoWardrobeChip(doc, 'trail_sparkler');

    // Unlocking & equipping trail_sparkler switches active trail style to sparkler
    assert.equal(b.raid.unlockCosmeticId('trail_sparkler', { equip: true, sync: false }), true);
    assert.equal(b.raid.getEquippedTrailConfig()?.id, 'trail_sparkler');
    assert.equal(b.raid.resolveCursorTrailStyle().style, 'sparkler');
    assert.equal(b.raid.readCosmeticsState().equipped.trail, 'trail_sparkler');
    b.raid.pushCursorTrailPoint(180, 190, rect, { burst: true });
    assert.equal(b.raid.getBoardFxState().trailStyle, 'sparkler');

    // Once owned, the trail appears in the Wardrobe as a usable chip: the
    // style tab exists only now, and the chip carries no unlock hint.
    b.raid.openAdventModal('wardrobe');
    wardrobeTabByLabel(doc, /Дуга и след/);
    const [sparklerChip] = wardrobeChips(doc, 'trail_sparkler');
    assert.equal(sparklerChip.disabled, false, 'owned trail is selectable');
    assert.equal(sparklerChip.querySelector('.style-chip-unlock'), null, 'no unlock hint on a usable chip');
    assert.match(sparklerChip.textContent, /Бенгальский огонёк/, 'untouched trail keeps its player name');
    assert.doesNotMatch(doc.querySelector('#advent-body')?.textContent || '', /День 0/);

    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech releases #99/#102: seasonal artifact & paced ornaments drop through real combat without overwriting due trophies', async () => {
  const b = await openMagitech({ setup(w) { wardrobeClock(w, '2026-12-20T12:00:00Z'); treeArtFixture(w); } });
  try {
    const doc = b.dom.window.document;
    // 1. Initially no tree and no banner
    assert.equal(doc.documentElement.getAttribute('data-raid-tree'), 'off');
    assert.equal(doc.querySelector('#garage-seasonal-banner').hidden, true);

    // 2. A real special-enemy death in a fresh Classic run drops a board artifact.
    // This exercises matchCell -> registerSkullEnd, with no ELEMENTAL_COMBAT metadata.
    const artifactSlot = 7;
    const artifactSkull = b.raid.makeSkull(false, true, 2);
    artifactSkull.hp = 1; artifactSkull.def = 0;
    b.raid.state.board[artifactSlot] = { type: 'skull', skull: artifactSkull };
    assert.equal(b.raid.hitSkullAt(artifactSlot, 1), true, 'special enemy dies through the real combat path');
    const firstDrop = b.raid.state.board[artifactSlot];
    assert.equal(firstDrop?.type, 'ornament', 'seasonal artifact appears on the board in Classic combat');
    assert.equal(firstDrop?.isArtifact, true);
    assert.equal(b.raid.state.trophyRemaining, 0, 'simultaneously due trophy stays queued instead of overwriting the artifact');
    assert.equal(b.raid.state.trophiesGenerated, 0, 'the deferred trophy is not counted as generated early');
    assert.equal(b.raid.readSeasonalState().events['2026_new_year'].stage, 'none', 'artifact is pending pickup until tapped');
    assert.equal(b.raid.claimOrnament(artifactSlot), true, 'tapping the artifact starts the Old Man quest');
    assert.equal(b.raid.readSeasonalState().events['2026_new_year'].stage, 'artifact_found');
    assert.equal(doc.documentElement.getAttribute('data-raid-tree'), 'off', 'tree does not appear before talking to Old Man');

    const deferredTrophySlot = 9;
    const deferredTrophySkull = b.raid.makeSkull(false, true, 2);
    deferredTrophySkull.hp = 1; deferredTrophySkull.def = 0;
    b.raid.state.board[deferredTrophySlot] = { type: 'skull', skull: deferredTrophySkull };
    assert.equal(b.raid.hitSkullAt(deferredTrophySlot, 1), true);
    assert.equal(b.raid.state.board[deferredTrophySlot]?.type, 'trophy', 'due trophy appears at the next kill after the artifact was collected');
    assert.equal(b.raid.state.trophiesGenerated, 1, 'deferred trophy is then counted exactly once');
    b.raid.state.board[deferredTrophySlot] = { type: 'sword' }; // keep later tree/board assertions isolated

    b.raid.onSeasonalGarageEntered({ showSurprisePopup: false });
    const askBtn = doc.querySelector('#gsb-ask-ded-btn');
    assert.ok(askBtn, 'Ask Old Man button is visible in Garage');
    askBtn.click();
    assert.equal(b.raid.isSeasonalModalOpen(), true);
    assert.match(doc.querySelector('#seasonal-body').textContent, /Новый год же на носу/);

    // 3. Confirming Old Man dialog puts event into surprise_pending (tree arrives on NEXT Garage entry)
    doc.querySelector('#seasonal-ask-confirm').click();
    assert.equal(b.raid.readSeasonalState().events['2026_new_year'].stage, 'surprise_pending');
    assert.equal(doc.documentElement.getAttribute('data-raid-tree'), 'off', 'tree waits for next Garage visit');

    // 4. Next Garage visit activates the giant tree between the catwalks with the first ornament hung
    assert.equal(b.raid.onSeasonalGarageEntered({ showSurprisePopup: true }), true);
    assert.equal(b.raid.readSeasonalState().events['2026_new_year'].stage, 'active');
    assert.equal(doc.documentElement.getAttribute('data-raid-tree'), 'active');
    assert.equal(doc.querySelector('#garage-tree-overlay').hidden, false);
    assert.equal(doc.querySelectorAll('#garage-tree-overlay .tree-ornament-node').length, 1);
    assert.equal(Object.keys(b.dom.window.RAID_ORNAMENT_ART || {}).length, 20);
    assert.match(doc.querySelector('#garage-tree-overlay .tree-ornament-node image')?.getAttribute('href') || '', /ornaments\/(?:fire|air|earth|water)_\w+\.webp/);

    // 5. A real boss death drops another board ornament; collecting it progresses the tree.
    // A 100%-chance boss drop makes the regression deterministic despite Math.random.
    const ornamentSlot = 8;
    const ornamentSkull = b.raid.makeSkull(true, true, 2);
    ornamentSkull.hp = 1; ornamentSkull.def = 0;
    b.raid.state.board[ornamentSlot] = { type: 'skull', skull: ornamentSkull };
    assert.equal(b.raid.hitSkullAt(ornamentSlot, 1), true);
    assert.equal(b.raid.state.board[ornamentSlot]?.type, 'ornament', 'boss kill places an ornament on the board');
    assert.equal(b.raid.state.board[ornamentSlot]?.isArtifact, undefined, 'event ornament is distinct from the quest artifact');
    assert.equal(b.raid.claimOrnament(ornamentSlot), true, 'collecting the dropped ornament progresses the tree');
    assert.equal(b.raid.state.seasonalOrnamentsDroppedThisRun, 1, 'physical ornament spawn counts against the per-raid cap');
    assert.equal(b.raid.state.seasonalOrnamentKillsSinceDrop, 0, 'the seven-kill pause starts when an ornament spawns');

    b.raid.onSeasonalChainResolved(9);
    const evNow = b.raid.readSeasonalState().events['2026_new_year'];
    assert.ok(evNow.items.length >= 2);
    assert.equal(evNow.stats.maxChain, 9);
    assert.equal(evNow.stats.chains5Plus, 1);
    assert.equal(evNow.stats.tilesCleared, 9);
    const gStatus = b.raid.getGarlandZoneStatus(evNow);
    assert.equal(gStatus.totalZones, 6);
    assert.equal(gStatus.litZones, 2, '9-tile chain fully ignites tree_spiral (6+) and lower_catwalks (8+)');
    assert.ok(gStatus.zones.find(z => z.id === 'upper_cables').litBulbs > 0, '9-tile chain partially lights upper_cables (9/10)');
    assert.ok(doc.querySelectorAll('#garage-tree-overlay .hangar-garland-zone.is-lit').length >= 1, 'lit hangar garland zone renders in Garage SVG');
    assert.ok(doc.querySelector('#garage-tree-overlay .tree-ornament-art'), 'swaying ornament art renders inside tree SVG');

    // Completing 12-tile chain + 10 chains of 5+ + 120 tiles ignites all 6 hangar garland zones
    for (let k = 0; k < 10; k++) b.raid.onSeasonalChainResolved(12);
    const evFull = b.raid.readSeasonalState().events['2026_new_year'];
    assert.equal(b.raid.getGarlandZoneStatus(evFull).litZones, 6, 'all 6 hangar garland zones ignite once combat mastery goals are met');

    const claim1 = b.raid.claimSeasonalDayQuest(1);
    assert.equal(claim1.ok, true);
    assert.equal(claim1.trail, 'trail_frost_mist');
    assert.ok(b.raid.readCosmeticsState().unlocked.includes('trail_frost_mist'));

    // Seven intervening special kills are blocked; the eighth can drop again.
    // Bosses obey the same pacing, and a raid stops at three ornament spawns.
    const raidOrnamentIds = [...b.raid.readSeasonalState().events['2026_new_year'].items];
    const rollRaidOrnament = () => b.raid.rollSeasonalBoardOrnamentDrop({
      region: 'earth', isBoss: true, boardOrnamentIds: raidOrnamentIds, runState: b.raid.state, rng: () => 0,
    });
    for (let kill = 0; kill < 7; kill++) assert.equal(rollRaidOrnament(), null, `special kill ${kill + 1} is inside the seven-kill pause`);
    const secondRaidOrnament = rollRaidOrnament();
    assert.equal(secondRaidOrnament?.kind, 'ornament', 'eighth special kill after a spawn may award the next ornament');
    raidOrnamentIds.push(secondRaidOrnament.item.id);
    for (let kill = 0; kill < 7; kill++) assert.equal(rollRaidOrnament(), null);
    const thirdRaidOrnament = rollRaidOrnament();
    assert.equal(thirdRaidOrnament?.kind, 'ornament');
    raidOrnamentIds.push(thirdRaidOrnament.item.id);
    for (let kill = 0; kill < 8; kill++) assert.equal(rollRaidOrnament(), null, 'three ornaments is the hard per-raid maximum, even for bosses');
    assert.equal(b.raid.state.seasonalOrnamentsDroppedThisRun, 3);
    assert.equal(b.raid.saveRun(), true, 'raid pacing counters are included in the checkpoint');
    assert.equal(b.raid.resumeSavedRun(), true, 'raid resumes with its seasonal drop limit intact');
    assert.equal(b.raid.state.seasonalOrnamentsDroppedThisRun, 3);
    assert.equal(b.raid.state.seasonalOrnamentKillsSinceDrop, 8);

    // 6. While the tree event still has < 20 ornaments, fortune cookies are hidden & do not drop from bosses
    assert.equal(b.raid.readSeasonalState().fortunes.unopened, 0, 'no fortune cookies drop before all 20 ornaments are collected');

    // 7. Tree modal opens cleanly (with garland illumination strip & quests section, fortunes tab hidden mid-event) and toggle hides/restores Hangar tree
    b.raid.openSeasonalTreeModal('tree');
    assert.equal(b.raid.isSeasonalModalOpen(), true);
    assert.equal(doc.querySelector('[data-seasonal-tab="fortunes"]').hidden, true, 'fortunes tab is hidden inside tree modal while event is incomplete');
    assert.equal(doc.documentElement.getAttribute('data-seasonal-open'), '1', 'hides background garage tree overlay while modal is open');
    assert.ok(doc.querySelectorAll('#garage-tree-overlay .garland-phase').length <= 2, 'garage SVG caps animated twinkle layers to <=2 global buckets');
    assert.ok(doc.querySelectorAll('.tree-viewer-scene .garland-phase').length <= 2, 'modal SVG caps animated twinkle layers to <=2 global buckets');
    assert.equal(doc.querySelector('.tree-viewer-scene svg image.tree-bg-art'), null, 'tree backdrop uses shared CSS background-image, not an SVG <image>');
    assert.ok(doc.querySelector('#tree-open-garlands-btn'), 'Tree tab shows hangar garland illumination strip');
    b.raid.openSeasonalTreeModal('quests');
    assert.equal(doc.querySelectorAll('.seasonal-garland-section .seasonal-quest-card.is-garland').length, 6, 'Quests tab renders all 6 progressive hangar garland quests');
    b.raid.openSeasonalTreeModal('tree');
    assert.equal(b.raid.setKeepTreeInGarage(false), false);
    assert.equal(doc.documentElement.getAttribute('data-raid-tree'), 'off');
    assert.equal(b.raid.setKeepTreeInGarage(true), true);
    assert.equal(doc.documentElement.getAttribute('data-raid-tree'), 'active');

    // Seed the completed tree for the showcase checks below. The separate #115
    // tests exercise the real kill -> board -> tap path and shared raid pacing.
    const completed = b.raid.readSeasonalState();
    completed.events['2026_new_year'].items = Array.from(b.raid.TREE_ORNAMENTS, o => o.id);
    b.dom.window.localStorage.setItem('raid:magitech:seasonal', JSON.stringify(completed));
    assert.equal(b.raid.readSeasonalState().events['2026_new_year'].items.length, 20);
    assert.deepEqual(Array.from(b.raid.getUnlockedSeasonalClassIds()), ['adventurer']);
    assert.equal(b.raid.getMissingFestiveGear(b.raid.readSeasonalState().events['2026_new_year']).length, 2, 'only unlocked adventurer hat & garland are eligible');
    assert.equal(b.raid.areFortunesAvailable(), false, 'fortunes stay gated until unlocked mechs receive their holiday gear');
    b.raid.closeSeasonalModal();

    // For this UI scenario, roll a pending item and explicitly claim its tile;
    // rolling alone never changes the collection.
    const rollAndClaimGear = (region) => {
      const before = JSON.stringify(b.raid.readSeasonalState().events['2026_new_year'].pilotHats);
      const drop = b.raid.rollSeasonalBoardOrnamentDrop({ region, isBoss: true, rng: () => 0.01 });
      assert.equal(drop.kind, 'festive_gear');
      assert.equal(JSON.stringify(b.raid.readSeasonalState().events['2026_new_year'].pilotHats), before);
      b.raid.state.board[7] = { type: 'ornament', festiveGear: { ...drop.gear } };
      assert.equal(b.raid.claimOrnament(7), true);
      return drop.gear;
    };
    const fg1 = rollAndClaimGear('fire');
    const fg2 = rollAndClaimGear('air');
    assert.equal(fg1.classId, 'adventurer');
    assert.equal(fg2.classId, 'adventurer');
    assert.equal(b.raid.hasPilotSantaHat('Human'), true);
    assert.equal(b.raid.hasMechCardGarland('adventurer'), true);
    assert.equal(b.raid.hasPilotSantaHat('Werewolf'), false, 'locked assassin never receives festive gear');

    // Now that all currently unlocked mechs are dressed, boss kills drop Rune Fortune Cookies —
    // as a board trophy tile that a tap banks without an enemy turn (#100).
    const fc1 = b.raid.rollSeasonalBoardOrnamentDrop({ region: 'earth', isBoss: true, rng: () => 0.01 });
    assert.equal(fc1.cookie, true);
    b.raid.state.board[9] = { type: 'ornament', fortune: true };
    assert.equal(b.raid.claimOrnament(9), true, 'tapping the cookie trophy banks it');
    assert.equal(b.raid.readSeasonalState().fortunes.unopened, 1, 'the tap, not the kill, banks the cookie');
    b.raid.openSeasonalTreeModal('fortunes');
    assert.equal(doc.querySelector('[data-seasonal-tab="fortunes"]').hidden, false, 'fortunes tab unlocks once all 20 event ornaments and unlocked mech gear are collected');
    const fortuneState = b.raid.readSeasonalState();
    fortuneState.fortunes.unopened = 2;
    b.dom.window.localStorage.setItem('raid:magitech:seasonal', JSON.stringify(fortuneState));
    const cracked = b.raid.crackFortuneCookie();
    const secondCracked = b.raid.crackFortuneCookie();
    assert.equal(cracked.ok, true); assert.equal(secondCracked.ok, true);
    assert.notEqual(cracked.quote.id, secondCracked.quote.id, 'each unopened cookie reveals a different aphorism');
    assert.ok(cracked.quote?.ru && cracked.quote?.en);
    assert.ok(cracked.quote?.authorRu && cracked.quote?.authorEn, 'new cookies feature a named author');
    assert.ok(cracked.quote?.sourceRu && cracked.quote?.sourceEn, 'new cookies retain their literary or historical source');
    const exhausted = b.raid.readSeasonalState();
    exhausted.fortunes.unopened = 1;
    exhausted.fortunes.openedIds = b.raid.FORTUNE_QUOTES.filter(q => q.authorRu).map(q => q.id);
    b.dom.window.localStorage.setItem('raid:magitech:seasonal', JSON.stringify(exhausted));
    const noRepeat = b.raid.crackFortuneCookie();
    assert.equal(noRepeat.ok, false); assert.equal(noRepeat.reason, 'complete', 'an exhausted pool returns no duplicate and does not spend the cookie');
    assert.equal(b.raid.readSeasonalState().fortunes.unopened, 1);
    b.raid.openSeasonalTreeModal('fortunes');
    assert.ok(Array.from(doc.querySelectorAll('.sf-quote-credit')).some(node => node.textContent.includes(cracked.quote.authorRu)), 'opened quote displays its author and source');
    assert.equal(doc.querySelector('#sf-crack-btn').disabled, true, 'the UI disables cracking after all unique aphorisms were discovered');
    assert.equal(b.raid.toggleFavoriteFortune(cracked.quote.id), true);
    assert.ok(b.raid.readSeasonalState().fortunes.favorites.includes(cracked.quote.id));
    b.raid.closeSeasonalModal();

    // Unlocking new mechs (assassin + rogue) automatically makes their Santa hats & garlands eligible.
    b.raid.unlockClass('assassin');
    b.raid.unlockClass('rogue');
    assert.equal(b.raid.getMissingFestiveGear(b.raid.readSeasonalState().events['2026_new_year']).length, 4, 'newly unlocked assassin & rogue add 4 festive gear items');
    for (let k = 0; k < 4; k++) {
      const gear = rollAndClaimGear('water');
      assert.ok(['assassin', 'rogue'].includes(gear.classId), 'only newly unlocked mechs drop missing gear');
    }
    assert.equal(b.raid.hasPilotSantaHat('Werewolf'), true);
    assert.equal(b.raid.hasPilotSantaHat('Sauren'), true);
    assert.equal(b.raid.hasMechCardGarland('assassin'), true);
    assert.equal(b.raid.hasMechCardGarland('rogue'), true);
    assert.match(b.raid.getFestiveGearQuote('assassin', 'hat', false), /демаскировка|праздник/i);
    assert.match(b.raid.getFestiveGearQuote('rogue', 'hat', false), /демаскировки|праздник/i);
    assert.doesNotMatch(b.raid.getFestiveGearQuote('assassin', 'hat', true), /[А-Яа-яЁё]/);
    assert.doesNotMatch(b.raid.getFestiveGearQuote('rogue', 'garland', true), /[А-Яа-яЁё]/);

    // Tree modal renders the Hangar Holiday Dress-Up showcase for unlocked pilots & toggle switches DOM state
    b.raid.openSeasonalTreeModal('tree');
    assert.ok(doc.querySelector('.tree-festive-box'), 'tree modal displays post-20/20 holiday dress-up box');
    assert.equal(doc.querySelectorAll('.tree-festive-chip').length, 3, 'dress-up grid lists exactly the 3 unlocked mechs');
    assert.ok(doc.querySelector('.tree-festive-quote'), 'dress-up box shows the selected pilot reaction quote');
    assert.equal(b.raid.setShowFestiveGear(false), false);
    assert.equal(b.raid.hasPilotSantaHat('Werewolf'), false);
    assert.equal(b.raid.hasMechCardGarland('assassin'), false);
    assert.equal(b.raid.setShowFestiveGear(true), true);
    assert.equal(b.raid.hasPilotSantaHat('Werewolf'), true);
    assert.equal(b.raid.hasMechCardGarland('assassin'), true);

    // 8. New Year bells soundtrack toggle works from tree modal, banner chip, and switches cleanly against winter/default
    const introAudio = doc.querySelector('#raid-intro-music');
    introAudio.load = () => {};
    introAudio.pause = () => {};
    introAudio.play = () => Promise.resolve();
    assert.equal(b.raid.hasNewYearMusicTrack(), true);
    assert.equal(b.raid.getMusicTheme(), 'default');
    const modalMusicToggle = doc.querySelector('#seasonal-newyear-music-toggle');
    assert.ok(modalMusicToggle, 'New Year bells music toggle exists inside tree modal');
    modalMusicToggle.checked = true;
    modalMusicToggle.dispatchEvent(new b.dom.window.Event('change', { bubbles: true }));
    assert.equal(b.raid.getMusicTheme(), 'newyear');
    assert.match(doc.querySelector('#raid-intro-music').src, /NovyGod_bells\.mp3/);
    assert.equal(doc.querySelector('#gsb-newyear-music-btn')?.getAttribute('aria-pressed'), 'true');
    b.raid.setMusicTheme('winter', { autoplay: false, enableIfMuted: false });
    assert.equal(b.raid.getMusicTheme(), 'winter');
    doc.querySelector('#gsb-newyear-music-btn').click();
    assert.equal(b.raid.getMusicTheme(), 'newyear');
    doc.querySelector('#gsb-newyear-music-btn').click();
    assert.equal(b.raid.getMusicTheme(), 'default');
    b.raid.closeSeasonalModal();
    assert.equal(doc.documentElement.getAttribute('data-seasonal-open'), null, 'resumes background garage tree animations after closing modal');

    // 9. Trophy-style physical ornament drop onto the combat board + single-tap claim without enemy turn + save/load round-trip
    b.raid.newGame('adventurer', 1, 'normal');
    const stRun = b.raid.state;
    const turnBefore = stRun.turn;
    const slotIdx = 7;
    stRun.board[slotIdx] = { type: 'ornament', ornamentId: 'earth_owl' };
    b.raid.renderBoard();
    const ornImg = doc.querySelector(`.cell[data-idx="${slotIdx}"] .ornament-art`);
    assert.ok(ornImg, 'ornament art img renders inside the combat board tile');
    assert.match(ornImg.getAttribute('src') || '', /ornaments\/earth_owl\.webp/);
    assert.equal(b.raid.canChainSelect(slotIdx, [slotIdx - 1]), false, 'ornament cannot join multi-tile chains');
    assert.equal(b.raid.saveRun(), true, 'run with ornament tile on board saves cleanly');
    assert.equal(b.raid.claimOrnament(slotIdx), true, 'tapping ornament tile claims it cleanly');
    assert.equal(b.raid.state.turn, turnBefore, 'claiming ornament does not advance enemy turn');
    assert.ok(b.raid.readSeasonalState().events['2026_new_year'].items.includes('earth_owl'), 'claimed ornament added to tree collection');

    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech #100: «Можно и убрать ёлочку» retires the tree, archives the unchosen trails and keeps cookie trophies', async () => {
  let setNow;
  const trails = ['trail_frost_mist', 'trail_stardust', 'trail_ember_comet', 'trail_neon_blade', 'trail_sparkler', 'trail_firework'];
  const b = await openMagitech({
    start: false,
    saved: {
      [magitechKey('raid:cosmetics:v1')]: JSON.stringify({
        unlocked: [...trails, 'badge_pine'],
        equipped: { trail: 'trail_firework', badge: 'badge_pine' },
      }),
    },
    setup(w) {
      setNow = mutableAdventClock(w, '2027-01-16T12:00:00Z');
      w.fetch = () => Promise.reject(new Error('offline'));
      w.HTMLCanvasElement.prototype.getContext = () => ({ setTransform() {}, clearRect() {}, beginPath() {}, moveTo() {}, arc() {}, fill() {} });
    },
  });
  const doc = b.dom.window.document, r = b.raid;
  try {
    seedFestiveEvent(b, { ornaments: 20, hats: ['adventurer'], garlands: ['adventurer'] });
    const seeded = r.readSeasonalState();
    seeded.fortunes.unopened = 3;
    b.dom.window.localStorage.setItem('raid:magitech:seasonal', JSON.stringify(seeded));

    // Retire button shows only inside the tree tab after 2027-01-15.
    r.openSeasonalTreeModal('tree');
    const retireBtn = doc.querySelector('#seasonal-retire-btn');
    assert.ok(retireBtn, 'retire button is visible to an active tree once the option opens');
    retireBtn.click();
    const confirmBtn = doc.querySelector('#tree-retire-confirm-btn');
    assert.ok(confirmBtn, 'confirmation sheet opens');
    const pick = doc.querySelector('input[name="tree-retire-souvenir"][value="trail:trail_stardust"]');
    assert.ok(pick, 'the owned tree trail is offered as a souvenir');
    assert.ok(doc.querySelector('input[name="tree-retire-souvenir"][value="badge:badge_pine"]'), 'the Fir badge is offered as a souvenir');
    pick.checked = true;
    confirmBtn.click();

    const retired = r.readSeasonalState();
    assert.ok(retired.treeRetire?.retiredAt > 0, 'retire record persisted in the seasonal blob');
    assert.equal(retired.treeRetire.souvenirKind, 'trail');
    assert.equal(retired.treeRetire.souvenirId, 'trail_stardust');
    assert.deepEqual([...retired.treeRetire.archivedTrails].sort(), trails.filter(t => t !== 'trail_stardust').sort(), 'every unchosen tree trail is archived, the souvenir is not');
    assert.equal(r.readCosmeticsState().equipped.trail, 'trail_stardust', 'an archived equipped trail is replaced by the chosen souvenir');
    assert.equal(doc.documentElement.getAttribute('data-raid-tree'), 'off', 'the garage tree goes away');

    // The tree modal collapses to the fortunes-only cookie jar.
    r.openSeasonalTreeModal('tree');
    assert.equal(doc.querySelector('[data-seasonal-tab="tree"]').hidden, true, 'tree tab hides after retirement');
    assert.equal(doc.querySelector('[data-seasonal-tab="fortunes"]').hidden, false, 'fortunes stay available');
    assert.equal(doc.querySelector('#seasonal-retire-btn'), null, 'retire button never shows again');
    r.closeSeasonalModal();

    // Cookie trophy: board tile renders, tap claims, no enemy turn passes.
    r.newGame('adventurer', 1, 'normal');
    const turnBefore = r.state.turn;
    r.state.board[7] = { type: 'ornament', fortune: true };
    r.renderBoard();
    assert.ok(doc.querySelector('.cell[data-idx="7"] .cookie-art'), 'fortune cookie renders as a board trophy tile');
    assert.equal(r.claimOrnament(7), true, 'tapping the cookie claims it');
    assert.equal(r.readSeasonalState().fortunes.unopened, 4, 'claimed cookie lands in the jar');
    assert.equal(r.state.turn, turnBefore, 'claiming the cookie does not advance the enemy turn');

    // Wardrobe: unchosen tree trails are archived and not shown at all; the
    // one souvenir trail stays visible and usable.
    r.openAdventModal('wardrobe');
    wardrobeTabByLabel(doc, /Дуга и след/);
    for (const id of trails) {
      if (id === 'trail_stardust') {
        const chip = doc.querySelector(`.style-chip[data-cosmetic-id="${id}"]`);
        assert.ok(chip, 'chip rendered for the souvenir trail');
        assert.equal(chip.disabled, false, 'the chosen souvenir is never archived');
        assert.match(chip.textContent, /Сувенир/i);
      } else {
        assertNoWardrobeChip(doc, id);
      }
    }
    assert.doesNotMatch(doc.querySelector('#advent-body')?.textContent || '', /Архив · вернётся/,
      'archived trails leave no labelled placeholder behind');
    assert.equal(r.equipCosmetic('trail', 'trail_firework'), false, 'archived trail cannot be equipped');
    assert.equal(r.equipCosmetic('trail', 'trail_stardust'), true, 'souvenir stays equippable');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

// The tree pack loads art over the network into IndexedDB, which jsdom does
// not have, so in tests the pack can never become ready and every packed URL
// is empty. These scenarios therefore supply the same artwork through the
// bundled-build globals the game itself falls back to (ornaments, festive
// portraits, gear), with versioned paths derived from the real pack manifest.
// Pack downloading/validation itself is covered by the unit tests with a
// fake store. Pair with wardrobeClock pinned inside the tree season so the
// tests do not depend on the real calendar date either.
function treeArtFixture(win) {
  const fs = require('node:fs'), path = require('node:path');
  const manifest = JSON.parse(fs.readFileSync(
    path.join(root, 'miniapp_preview/content/holidays/tree/v1/manifest.json'), 'utf8'));
  const byId = Object.fromEntries(manifest.assets.map(asset => [asset.id, asset]));
  const versioned = (file, id) => `miniapp_preview/assets/${file}?v=${byId[id].sha256.slice(0, 12)}`;
  win.RAID_ORNAMENT_ART = Object.fromEntries(Object.keys(byId)
    .filter(id => /^(?:fire|air|earth|water)_/.test(id))
    .map(id => [id, versioned(`ornaments/${id}.webp`, id)]));
  win.RAID_FESTIVE_PILOT_ART = Object.fromEntries(Object.keys(byId)
    .filter(id => id.startsWith('pilot_festive_'))
    .map(id => {
      const slug = id.slice('pilot_festive_'.length);
      return [slug, versioned(`pilots/${slug}_festive.webp`, id)];
    }));
  win.RAID_FESTIVE_GEAR_ART = {
    hat: versioned('pilot_santa_hat.webp', 'hat'),
    garland: versioned('mech_garland.webp', 'garland'),
  };
  win.RAID_GARAGE_TREE_ART = versioned('tree_bg.webp', 'tree_bg');
}

// Helpers below seed collection progress, but every spawned tile in the #115
// scenarios comes from the real combat registration path.
function seedFestiveEvent(b, { ornaments = 20, hats = [], garlands = [], key = 'raid:magitech:seasonal' } = {}) {
  const st = b.raid.readSeasonalState();
  const ev = st.events['2026_new_year'];
  ev.stage = 'active';
  ev.startedAt = Date.now() - 8 * 24 * 60 * 60 * 1000;
  ev.items = Array.from(b.raid.TREE_ORNAMENTS, o => o.id).slice(0, ornaments);
  ev.pilotHats = [...hats]; ev.mechGarlands = [...garlands];
  st.fortunes.unopened = 0;
  b.dom.window.localStorage.setItem(key, JSON.stringify(st));
}
function killFestiveBoss(b, slot = null) {
  const r = b.raid, s = r.state;
  // Keep a sequence of direct combat kills below unrelated reward-menu limits.
  s.hero.xp = 0; s.hero.gold = 0;
  const idx = slot ?? s.board.findIndex(c => c?.type === 'sword');
  assert.ok(idx >= 0, 'a normal tile is available for the boss fixture');
  const boss = r.makeSkull(true, true, 2);
  boss.hp = 1; boss.def = 0; boss.atk = 0;
  s.board[idx] = { type: 'skull', skull: boss };
  assert.equal(r.hitSkullAt(idx, 1), true, 'the boss dies through the combat path');
  return idx;
}
function findFestiveGear(b, kind = null) {
  return b.raid.state.board.findIndex(c => c?.type === 'ornament' && c.festiveGear && (!kind || c.festiveGear.kind === kind));
}

test('magitech #116: earned festive portraits follow every pilot and live UI changes', async () => {
  const b = await openMagitech({ start: false, setup(w) { wardrobeClock(w, '2026-12-20T12:00:00Z'); treeArtFixture(w); } });
  const r = b.raid, doc = b.dom.window.document;
  const pilots = [
    ['adventurer', 'Human', 'mercenary'], ['ranger', 'Elf', 'biochemist'],
    ['warrior', 'Dwarf', 'breacher'], ['rogue', 'Sauren', 'quartermaster'],
    ['priest', 'Faun', 'survivalist'], ['barbarian', 'Orc', 'assault'],
    ['raider', 'Halfling', 'armorer'], ['assassin', 'Werewolf', 'interceptor'],
    ['paladin', 'Dragonkin', 'thermite'], ['mage', 'Changeling', 'tactician'],
  ];
  const ids = pilots.map(([id]) => id);
  function check(node, slug, festive, where) {
    assert.ok(node, `${where}: portrait exists`);
    const img = node.tagName === 'IMG' ? node : node.querySelector('img');
    assert.ok(img, `${where}: has an image`);
    assert.match(img.getAttribute('src'), new RegExp(`/pilots/${slug}_${festive ? 'festive' : 'portrait'}\\.webp(?:\\?v=[0-9a-f]{12})?$`), where);
    if (node.classList.contains('pilot-hat-host')) assert.equal(node.dataset.santaHat, festive ? '1' : '0', `${where}: cosmetic state`);
  }
  try {
    // A stale/foreign save cannot expose a hat on a still-locked pilot.
    seedFestiveEvent(b, { hats: ids });
    r.applyFestiveGearToDom();
    check(doc.querySelector('#garage-comms-avatar-wrap'), 'mercenary', true, 'garage comms');
    assert.equal(r.openClassEditor('mage'), true);
    check(doc.querySelector('#ce-pilot-sum-wrap'), 'tactician', false, 'locked pilot');
    doc.querySelector('#class-editor-back').click();

    for (const id of ids) growClass(r, id, 5);
    seedFestiveEvent(b, { hats: ids.filter(id => id !== 'mage') });
    r.applyFestiveGearToDom();
    r.showClassPicker();
    r.closeSeasonalModal(); // dismiss the event's first-arrival story if shown
    doc.querySelector('.picker-card-btn[data-class-id="barbarian"]').click();
    doc.querySelector('.mech-cockpit-art').click();
    check(doc.querySelector('.mech-pilot-small-portrait'), 'assault', true, 'pilot details');
    doc.querySelector('.mech-pilot-arrow.next').click();
    check(doc.querySelector('.mech-pilot-small-portrait'), 'armorer', true, 'next pilot');
    doc.querySelector('.mech-pilot-arrow.previous').click();
    check(doc.querySelector('.mech-pilot-small-portrait'), 'assault', true, 'previous pilot');

    // Both compact journal strips and the expanded dossier use the same policy.
    assert.equal(r.openStoryJournal('dossiers'), true);
    check(doc.querySelector('.story-dossier-card[data-dossier-id="adventurer"] img'), 'mercenary', true, 'dossier strip');
    check(doc.querySelector('.story-dossier-card[data-dossier-id="mage"] img'), 'tactician', false, 'unearned dossier strip');
    doc.querySelector('.story-dossier-card[data-dossier-id="adventurer"]').click();
    check(doc.querySelector('.story-dossier-sheet[data-dossier-id="adventurer"] .pilot-hat-host'), 'mercenary', true, 'expanded dossier');
    doc.querySelector('#story-journal-close').click();

    // The actual tree switch updates all portraits, not just the selected chip.
    r.openSeasonalTreeModal('tree');
    for (const [id, , slug] of pilots) check(doc.querySelector(`[data-festive-cid="${id}"] .pilot-hat-host`), slug, id !== 'mage', `tree ${id}`);
    let toggle = doc.querySelector('#seasonal-festive-gear-toggle');
    assert.ok(toggle && toggle.checked);
    toggle.checked = false; toggle.dispatchEvent(new b.dom.window.Event('change', { bubbles: true }));
    for (const [id, , slug] of pilots) check(doc.querySelector(`[data-festive-cid="${id}"] .pilot-hat-host`), slug, false, `tree hidden ${id}`);
    toggle = doc.querySelector('#seasonal-festive-gear-toggle');
    toggle.checked = true; toggle.dispatchEvent(new b.dom.window.Event('change', { bubbles: true }));
    check(doc.querySelector('[data-festive-cid="adventurer"] .pilot-hat-host'), 'mercenary', true, 'tree restored');
    r.closeSeasonalModal();

    assert.equal(r.openClassEditor('barbarian'), true);
    for (const [id, race, slug] of pilots) check(doc.querySelector(`.ce-pilot-option[data-race="${race}"] .pilot-hat-host`), slug, id !== 'mage', `editor ${id}`);
    check(doc.querySelector('#ce-pilot-sum-wrap'), 'assault', true, 'editor selected');
    doc.querySelector('.ce-pilot-option[data-race="Changeling"]').click();
    check(doc.querySelector('#ce-pilot-sum-wrap'), 'tactician', false, 'editor changed to unearned');
    doc.querySelector('.ce-pilot-option[data-race="Human"]').click();
    check(doc.querySelector('#ce-pilot-sum-wrap'), 'mercenary', true, 'editor changed to earned');
    r.setShowFestiveGear(false);
    check(doc.querySelector('#ce-pilot-sum-wrap'), 'mercenary', false, 'editor hidden');
    r.setShowFestiveGear(true);
    check(doc.querySelector('#ce-pilot-sum-wrap'), 'mercenary', true, 'editor restored');
    const earned = r.readSeasonalState(); earned.events['2026_new_year'].pilotHats.push('mage');
    b.dom.window.localStorage.setItem('raid:magitech:seasonal', JSON.stringify(earned));
    r.applyFestiveGearToDom();
    check(doc.querySelector('.ce-pilot-option[data-race="Changeling"] .pilot-hat-host'), 'tactician', true, 'newly earned hat');
    doc.querySelector('.ce-pilot-option[data-race="Changeling"]').click();
    check(doc.querySelector('#ce-pilot-sum-wrap'), 'tactician', true, 'newly earned selection');
    doc.querySelector('#class-editor-back').click();

    assert.equal(r.openStoryIntro(), true);
    check(doc.querySelector('#story-intro-avatar'), 'mercenary', true, 'intro replay');
    r.setShowFestiveGear(false);
    check(doc.querySelector('#story-intro-avatar'), 'mercenary', false, 'intro hidden');
    r.setShowFestiveGear(true);
    doc.querySelector('#story-intro-skip').click();
    assert.equal(r.showCapsuleReveal('ranger', { markSeen: false }), true);
    check(doc.querySelector('#story-capsule-avatar'), 'biochemist', true, 'capsule');
    check(doc.querySelector('#story-capsule-ded-avatar'), 'mercenary', true, 'capsule Ded');
    r.setShowFestiveGear(false);
    check(doc.querySelector('#story-capsule-avatar'), 'biochemist', false, 'capsule hidden');
    r.setShowFestiveGear(true);
    doc.querySelector('#story-capsule-close').click();

    r.setSelectedClassId('adventurer'); r.newGame(116);
    doc.querySelector('#stats-btn').click();
    check(doc.querySelector('#modal-body .stats-pilot-avatar-wrap'), 'mercenary', true, 'stats');
    r.setLanguage('en');
    check(doc.querySelector('#modal-body .stats-pilot-avatar-wrap'), 'mercenary', true, 'stats after language change');
    r.setShowFestiveGear(false);
    check(doc.querySelector('#modal-body .stats-pilot-avatar-wrap'), 'mercenary', false, 'stats hidden');
    r.setShowFestiveGear(true);
    check(doc.querySelector('#modal-body .stats-pilot-avatar-wrap'), 'mercenary', true, 'stats restored');
    const st = r.readSeasonalState(); st.events['2026_new_year'].stage = 'surprise_pending';
    b.dom.window.localStorage.setItem('raid:magitech:seasonal', JSON.stringify(st));
    r.applyFestiveGearToDom();
    check(doc.querySelector('#modal-body .stats-pilot-avatar-wrap'), 'mercenary', false, 'inactive event');
    st.events['2026_new_year'].stage = 'active';
    b.dom.window.localStorage.setItem('raid:magitech:seasonal', JSON.stringify(st));
    doc.querySelector('#modal-body > .btn').click();
    endBuiltRaid(r);
    await until(() => doc.querySelector('#gameover-story-note img'));
    check(doc.querySelector('#gameover-story-note img'), 'mercenary', true, 'end-of-raid remark');
    r.setShowFestiveGear(false);
    check(doc.querySelector('#gameover-story-note img'), 'mercenary', false, 'end-of-raid remark hidden');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech #115: every hat drop, pickup and board label uses the right RU and EN pilot name', async () => {
  const b = await openMagitech({ setup: w => orbAnimationHarness(w, { reduced: true, webAnimations: false }) });
  const pilots = [
    ['adventurer', 'Дед', 'Деда', 'Old Man'],
    ['barbarian', 'Штурмовик', 'Штурмовика', 'Assault'],
    ['mage', 'Тактик', 'Тактика', 'Tactician'],
    ['ranger', 'Биохимик', 'Биохимика', 'Biochemist'],
    ['rogue', 'Снабженец', 'Снабженца', 'Quartermaster'],
    ['paladin', 'Термит', 'Термита', 'Thermite'],
    ['priest', 'Выживальщик', 'Выживальщика', 'Survivalist'],
    ['raider', 'Бронник', 'Бронника', 'Armorer'],
    ['warrior', 'Проломщик', 'Проломщика', 'Breacher'],
    ['assassin', 'Перехватчик', 'Перехватчика', 'Interceptor'],
  ];
  const ids = pilots.map(([id]) => id), r = b.raid, doc = b.dom.window.document;
  try {
    ids.forEach(id => r.unlockClass(id));
    // The stats portrait starts with a race ID; normalize it for per-pilot CSS
    // without breaking the cosmetic switch or the real summary renderer.
    seedFestiveEvent(b, { hats: ids, garlands: ids });
    const summary = doc.createElement('div');
    r.renderCharacterSummary(summary); doc.body.appendChild(summary);
    const summaryAvatar = summary.querySelector('.stats-pilot-avatar-wrap');
    assert.equal(summaryAvatar.dataset.pilotClass, 'Human');
    r.applyFestiveGearToDom();
    assert.equal(summaryAvatar.dataset.pilotClass, 'adventurer');
    assert.equal(summaryAvatar.dataset.santaHat, '1');
    r.setShowFestiveGear(false); assert.equal(summaryAvatar.dataset.santaHat, '0');
    r.setShowFestiveGear(true); assert.equal(summaryAvatar.dataset.santaHat, '1');
    summary.remove();
    for (const lang of ['ru', 'en']) {
      r.setLanguage(lang);
      for (const [id, , genitive, english] of pilots) {
        seedFestiveEvent(b, { hats: ids.filter(other => other !== id), garlands: ids });
        const drop = r.rollSeasonalBoardOrnamentDrop({ isBoss: true, rng: () => 0 });
        assert.deepEqual(JSON.parse(JSON.stringify(drop.gear)), { kind: 'hat', classId: id });
        assert.equal(drop.toast, lang === 'ru'
          ? `🎅 На поле шапочка для ${genitive}! Тапни, чтобы забрать`
          : `🎅 A hat for ${english} dropped on the board! Tap to collect`);
        r.state.board[0] = { type: 'ornament', festiveGear: { ...drop.gear } };
        r.renderBoard();
        assert.equal(doc.querySelector('.cell[data-idx="0"]').getAttribute('aria-label'), lang === 'ru'
          ? `Шапочка для пилота ${genitive}: тапни, чтобы забрать без хода врагов`
          : `Hat for pilot ${english} (tap to collect without enemy turn)`);
        assert.equal(r.claimOrnament(0), true, `${lang}: ${id} hat can be picked up`);
        const prefix = lang === 'ru' ? `🎅 Шапочка для ${genitive}!` : `🎅 Santa hat for ${english}!`;
        assert.ok(r.state.log.some(line => line.includes(prefix)), `${lang}: pickup says ${prefix}`);
      }
      // The showcase and garland speaker still use nominative callsigns.
      seedFestiveEvent(b, { hats: ids, garlands: ids });
      r.openSeasonalTreeModal('tree');
      for (const [id, nominative, , english] of pilots) {
        assert.equal(doc.querySelector(`[data-festive-cid="${id}"] .tree-festive-name`).textContent, lang === 'ru' ? nominative : english);
      }
      r.closeSeasonalModal();
      seedFestiveEvent(b, { hats: ids, garlands: ids.filter(id => id !== 'adventurer') });
      const garland = r.rollSeasonalBoardOrnamentDrop({ isBoss: true, rng: () => 0 });
      r.state.board[0] = { type: 'ornament', festiveGear: { ...garland.gear } };
      assert.equal(r.claimOrnament(0), true);
      assert.ok(r.state.log.some(line => line.includes(lang === 'ru' ? 'Дед: «' : 'Old Man: “')), 'garland reaction keeps its nominative speaker');
    }
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech #115: real chain drops a hat, saves it across restart, and tap claims gear without a turn or stealing the trophy', async () => {
  const setup = w => { wardrobeClock(w, '2026-12-20T12:00:00Z'); treeArtFixture(w); orbAnimationHarness(w, { reduced: true, webAnimations: false }); w.Math.random = () => 0; };
  let b = await openMagitech({ setup });
  try {
    let r = b.raid, doc = b.dom.window.document;
    seedFestiveEvent(b);
    r.state.trophyRemaining = 1;
    // An old-format tree tile can coexist with the new gear tile in the save.
    r.state.board[35] = { type: 'ornament', ornamentId: 'earth_owl' };
    const boss = r.makeSkull(true, true, 2);
    boss.hp = 1; boss.def = 0; boss.atk = 0;
    r.state.board[2] = { type: 'skull', skull: boss };
    r.renderBoard();
    raidDrag(b);
    raidPointer(b.dom.window, b.dom.window, 'pointerup');
    await until(() => r.state.turn === 1 && !r.state.resolving && !r.state.pendingModal);

    let slot = findFestiveGear(b, 'hat');
    assert.ok(slot >= 0, 'a real combat chain leaves the hat on the board');
    assert.equal(r.hasPilotSantaHat('Human'), false, 'the hat is not owned just because it dropped');
    assert.equal(r.hasMechCardGarland('adventurer'), false);
    assert.equal(r.state.seasonalOrnamentsDroppedThisRun, 1);
    assert.equal(r.state.trophyRemaining, 0, 'the simultaneous trophy is deferred');
    assert.equal(r.state.trophiesGenerated, 0);
    const quote = r.getFestiveGearQuote('adventurer', 'hat', false);
    assert.ok(!r.state.log.some(line => line.includes(quote)), 'the pilot does not react before pickup');
    const autoSave = JSON.parse(r.collectLocalActiveRuns().classic.raw);
    assert.deepEqual(JSON.parse(JSON.stringify(autoSave.state.board[slot].festiveGear)), { kind: 'hat', classId: 'adventurer' }, 'normal turn settlement checkpoints the uncollected reward');
    assert.ok(autoSave.state.board.some(c => c.ornamentId === 'earth_owl'), 'released ornament save format is still accepted');

    b = await reopenMagitech(b, { setup });
    r = b.raid; doc = b.dom.window.document;
    assert.equal(r.resumeSavedRun('classic'), true);
    slot = findFestiveGear(b, 'hat');
    assert.ok(slot >= 0, 'the same unclaimed hat survives a full page restart');
    assert.equal(r.state.seasonalOrnamentsDroppedThisRun, 1);
    assert.equal(r.hasPilotSantaHat('Human'), false);
    assert.ok(r.state.board.some(c => c.ornamentId === 'earth_owl'));
    let cell = doc.querySelector(`.cell[data-idx="${slot}"]`);
    assert.match(cell.querySelector('.festive-gear-art').getAttribute('src'), /pilot_santa_hat\.webp\?v=[a-f0-9]{12}$/);
    assert.match(cell.getAttribute('aria-label'), /Шапочка для пилота Деда/);
    r.setLanguage('en'); r.renderBoard();
    assert.match(doc.querySelector(`.cell[data-idx="${slot}"]`).getAttribute('aria-label'), /Hat for pilot Old Man/);
    r.setLanguage('ru'); r.renderBoard();
    assert.equal(r.canChainSelect(slot, [(slot + 1) % 36]), false, 'gear cannot be swept into a chain');

    const turn = r.state.turn, hp = r.state.hero.hp;
    cell = doc.querySelector(`.cell[data-idx="${slot}"]`);
    raidPointer(b.dom.window, cell, 'pointerdown');
    raidPointer(b.dom.window, b.dom.window, 'pointerup');
    assert.equal(r.hasPilotSantaHat('Human'), true, 'an actual tap adds the hat');
    assert.equal(r.state.turn, turn, 'pickup never advances an enemy turn');
    assert.equal(r.state.hero.hp, hp);
    assert.ok(r.state.log.some(line => line.includes(quote)), 'the pilot reaction appears on pickup');
    assert.equal(findFestiveGear(b, 'hat'), -1);

    const oldToy = r.state.board.findIndex(c => c?.ornamentId === 'earth_owl');
    assert.ok(oldToy >= 0);
    assert.equal(r.claimOrnament(oldToy), true, 'an already-owned legacy tile remains collectable');
    assert.equal(r.readSeasonalState().fortunes.unopened, 0, 'a duplicate toy does not unlock cookies while gear is missing');
    const trophySlot = killFestiveBoss(b);
    assert.equal(r.state.board[trophySlot].type, 'trophy', 'the deferred trophy appears on the next eligible kill');
    assert.equal(r.state.trophiesGenerated, 1);

    r.state.seasonalOrnamentKillsSinceDrop = 7; // the previous kill plus six more special kills
    const garlandSlot = killFestiveBoss(b);
    assert.equal(r.state.board[garlandSlot]?.festiveGear?.kind, 'garland');
    assert.equal(r.hasMechCardGarland('adventurer'), false);
    assert.equal(r.state.seasonalOrnamentsDroppedThisRun, 2);
    r.renderBoard();
    assert.match(doc.querySelector(`.cell[data-idx="${garlandSlot}"] .festive-gear-art`).getAttribute('src'), /mech_garland\.webp\?v=[a-f0-9]{12}$/);
    assert.match(doc.querySelector(`.cell[data-idx="${garlandSlot}"]`).getAttribute('aria-label'), /Гирлянда для меха/);
    r.setLanguage('en'); r.renderBoard();
    assert.match(doc.querySelector(`.cell[data-idx="${garlandSlot}"]`).getAttribute('aria-label'), /Garland for Adventurer/);
    r.setLanguage('ru'); r.renderBoard();
    assert.equal(r.saveRun(), true);
    b = await reopenMagitech(b, { setup });
    r = b.raid; doc = b.dom.window.document;
    assert.equal(r.resumeSavedRun('classic'), true);
    slot = findFestiveGear(b, 'garland');
    assert.ok(slot >= 0, 'the garland also survives a page restart');
    const garlandTurn = r.state.turn;
    cell = doc.querySelector(`.cell[data-idx="${slot}"]`);
    raidPointer(b.dom.window, cell, 'pointerdown');
    raidPointer(b.dom.window, b.dom.window, 'pointerup');
    assert.equal(r.hasMechCardGarland('adventurer'), true);
    assert.equal(r.state.turn, garlandTurn);
    assert.equal(r.areFortunesAvailable(), true);
    r.state.seasonalOrnamentKillsSinceDrop = 7; // the previous kill plus six more special kills, like every gift drop
    killFestiveBoss(b);
    const cookieSlot = r.state.board.findIndex(c => c?.type === 'ornament' && c.fortune);
    assert.ok(cookieSlot >= 0, 'the boss kill leaves a cookie trophy on the board');
    assert.equal(r.readSeasonalState().fortunes.unopened, 0, 'the cookie is not banked until tapped');
    assert.equal(r.claimOrnament(cookieSlot), true, 'tapping the cookie trophy banks it');
    assert.equal(r.readSeasonalState().fortunes.unopened, 1, 'cookies resume after all currently unlocked gear is collected');

    r.unlockClass('rogue');
    assert.equal(r.getMissingFestiveGear(r.readSeasonalState().events['2026_new_year']).length, 2);
    r.state.seasonalOrnamentKillsSinceDrop = 7;
    const newMechSlot = killFestiveBoss(b);
    assert.equal(r.state.board[newMechSlot].festiveGear.classId, 'rogue', 'newly unlocked mechs become eligible');
    assert.equal(r.readSeasonalState().fortunes.unopened, 1, 'new missing gear blocks further cookies');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech #115: 20 collected toys, pending uniqueness and shared seven-kill/three-drop pacing through real boss kills', async () => {
  const b = await openMagitech({ setup(w) { w.Math.random = () => 0; } });
  try {
    const r = b.raid;
    seedFestiveEvent(b, { ornaments: 19 });
    r.unlockClass('rogue');
    r.state.trophyRemaining = 30;
    let slot = killFestiveBoss(b);
    const lastToy = r.state.board[slot];
    assert.equal(lastToy.type, 'ornament');
    assert.ok(lastToy.ornamentId && !lastToy.festiveGear, 'the twentieth ornament must be collected, not merely dropped');
    assert.equal(r.readSeasonalState().events['2026_new_year'].items.length, 19);
    assert.equal(r.state.seasonalOrnamentsDroppedThisRun, 1);

    for (let k = 0; k < 8; k++) {
      killFestiveBoss(b);
      assert.equal(findFestiveGear(b), -1, 'even a boss cannot drop gear while the last toy is still lying on the board');
      assert.equal(r.readSeasonalState().fortunes.unopened, 0);
    }
    slot = r.state.board.findIndex(c => c?.ornamentId === lastToy.ornamentId);
    assert.ok(slot >= 0); assert.equal(r.claimOrnament(slot), true);
    assert.equal(r.readSeasonalState().events['2026_new_year'].items.length, 20);
    const firstGearSlot = killFestiveBoss(b);
    const first = r.state.board[firstGearSlot].festiveGear;
    assert.equal(first.kind, 'hat');
    assert.equal(r.state.seasonalOrnamentsDroppedThisRun, 2, 'gear shares the ornament counter');
    assert.equal(r.state.seasonalOrnamentKillsSinceDrop, 0);
    assert.equal(r.hasPilotSantaHat('Human'), false);

    for (let k = 0; k < 7; k++) {
      killFestiveBoss(b);
      assert.equal(r.state.board.filter(c => c?.festiveGear).length, 1, `intervening special kill ${k + 1} cannot spawn a second gear tile`);
    }
    const secondGearSlot = killFestiveBoss(b);
    const second = r.state.board[secondGearSlot].festiveGear;
    assert.ok(second && (first.kind !== second.kind || first.classId !== second.classId), 'a pending reward is reserved and cannot drop twice');
    assert.equal(r.state.seasonalOrnamentsDroppedThisRun, 3);
    assert.equal(r.readSeasonalState().fortunes.unopened, 0, 'uncollected gear cannot turn into a cookie');
    for (let k = 0; k < 8; k++) killFestiveBoss(b);
    assert.equal(r.state.board.filter(c => c?.festiveGear).length, 2, 'the three-drop cap also blocks bosses despite more eligible gear');
    assert.equal(r.state.seasonalOrnamentsDroppedThisRun, 3);
    assert.equal(r.state.seasonalOrnamentKillsSinceDrop, 8);
    r.placeNewTiles({}); // direct hit fixtures do not execute the normal refill boundary
    assert.equal(r.saveRun(), true);
    assert.equal(r.resumeSavedRun('classic'), true);
    assert.equal(r.state.seasonalOrnamentsDroppedThisRun, 3);
    assert.equal(r.state.board.filter(c => c?.festiveGear).length, 2);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech #115: festive drops use ornament odds and normal raid rules, never auto-award in Daily or Beer', async () => {
  const b = await openMagitech({ setup(w) { w.Math.random = () => 0; } });
  try {
    const r = b.raid, doc = b.dom.window.document;
    seedFestiveEvent(b);
    const state = () => ({ seasonalOrnamentsDroppedThisRun: 0, seasonalOrnamentKillsSinceDrop: 8 });
    assert.equal(r.rollSeasonalBoardOrnamentDrop({ rng: () => 0.349, runState: state() }).kind, 'festive_gear', '35% succeeds at 0.349');
    assert.equal(r.rollSeasonalBoardOrnamentDrop({ rng: () => 0.35, runState: state() }), null, '35% fails at 0.35');
    assert.equal(r.rollSeasonalBoardOrnamentDrop({ isBoss: true, rng: () => 0.999, runState: state() }).kind, 'festive_gear', 'an eligible boss is guaranteed');
    assert.equal(r.rollSeasonalBoardOrnamentDrop({ isBoss: true, canSpawn: false, rng: () => 0, runState: state() }), null, 'occupied/unavailable slot cannot grant gear');
    assert.equal(r.onSeasonalSpecialKill({ isBoss: true, canSpawn: false, rng: () => 0, runState: state() }), null, 'the old public hook cannot auto-grant gear either');
    assert.equal(r.hasPilotSantaHat('Human'), false);
    assert.equal(r.hasMechCardGarland('adventurer'), false);

    // A stale cloud checkpoint can arrive before its class/tree progress. Do
    // not eat the tile until the profile is actually eligible to claim it.
    r.state.board[34] = { type: 'ornament', festiveGear: { kind: 'hat', classId: 'rogue' } };
    const before = r.state.turn;
    assert.equal(r.claimOrnament(34), false, 'a locked mech keeps its pending reward');
    assert.equal(r.state.board[34].festiveGear.classId, 'rogue');
    seedFestiveEvent(b, { ornaments: 19 });
    r.state.board[34] = { type: 'ornament', festiveGear: { kind: 'hat', classId: 'adventurer' } };
    assert.equal(r.claimOrnament(34), false, 'an incomplete tree keeps its pending reward');
    assert.equal(r.state.board[34].festiveGear.classId, 'adventurer');
    assert.equal(r.state.turn, before);
    seedFestiveEvent(b);

    // Every missing reward can be pending at once; no available roll is not
    // the same as completion and cannot open the cookie branch on a boss.
    r.state.board[34] = { type: 'ornament', festiveGear: { kind: 'hat', classId: 'adventurer' } };
    r.state.board[35] = { type: 'ornament', festiveGear: { kind: 'garland', classId: 'adventurer' } };
    r.state.trophyRemaining = 30;
    killFestiveBoss(b);
    assert.equal(r.state.board.filter(c => c?.festiveGear).length, 2, 'all-pending rewards are reserved');
    assert.equal(r.areFortunesAvailable(), false);
    assert.equal(r.readSeasonalState().fortunes.unopened, 0, 'a boss cannot award a cookie while all gear is pending');

    for (const mode of ['classic', 'sprint', 'pretzel']) {
      doc.querySelector('#mode-select').value = mode;
      r.newGame(115);
      r.state.board = Array.from({ length: 36 }, () => ({ type: 'sword' }));
      r.state.trophyRemaining = 30;
      const slot = killFestiveBoss(b);
      assert.equal(r.state.mode, mode);
      assert.equal(r.state.board[slot]?.festiveGear?.kind, 'hat', `${mode} physically drops the hat`);
      assert.equal(r.hasPilotSantaHat('Human'), false);
    }
    const daily = r.getDailyContract('2026-12-02', 2);
    r.newGame(daily.seed, daily);
    r.state.board = Array.from({ length: 36 }, () => ({ type: 'sword' }));
    assert.ok(r.state.dailyContract);
    let slot = killFestiveBoss(b);
    assert.notEqual(r.state.board[slot]?.type, 'ornament', 'Daily uses its pinned loot rules');
    assert.equal(r.hasPilotSantaHat('Human'), false);
    const beer = { targetTgId: 88042, targetHistoryId: 'rival-run', seed: 115, category: 1, difficulty: 1, classId: 'adventurer', region: 'earth' };
    r.newGame(beer.seed, null, beer);
    r.state.board = Array.from({ length: 36 }, () => ({ type: 'sword' }));
    assert.ok(r.state.beerChallenge);
    slot = killFestiveBoss(b);
    assert.notEqual(r.state.board[slot]?.type, 'ornament', 'Beer uses its pinned loot rules');
    assert.equal(r.hasPilotSantaHat('Human'), false);
    assert.equal(r.readSeasonalState().fortunes.unopened, 0);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech #115: saved gear and old ornaments are protected from skills, Greasy, invalid saves and duplicate progress', async () => {
  const b = await openMagitech({ setup(w) { w.Math.random = () => 0; } });
  try {
    const r = b.raid;
    seedFestiveEvent(b, { ornaments: 19 });
    r.state.trophyRemaining = 30;
    const toySlot = killFestiveBoss(b);
    const toy = r.state.board[toySlot].ornamentId;
    const quest = r.claimSeasonalDayQuest(1);
    assert.equal(quest.ok, true);
    assert.ok(quest.ornaments.includes(toy), 'the quest can acquire a toy already waiting on the board');
    assert.equal(r.readSeasonalState().events['2026_new_year'].items.length, 20);
    assert.equal(r.claimOrnament(toySlot), true);
    assert.equal(r.readSeasonalState().fortunes.unopened, 0, 'the duplicate toy cannot bypass the gear gate');

    r.state.seasonalOrnamentKillsSinceDrop = 7;
    const gearSlot = killFestiveBoss(b);
    const gear = r.state.board[gearSlot].festiveGear;
    assert.equal(gear.kind, 'hat');
    r.state.board[14] = { type: 'ornament', ornamentId: 'earth_owl', isArtifact: true };
    r.state.board[15] = { type: 'ornament', festiveGear: { kind: 'garland', classId: 'adventurer' } };
    r.state.skills = ['fireball', 'slash', 'hack', 'haste'];
    r.state.skillCooldowns = { fireball: 0, slash: 0, hack: 0, haste: 0 };
    for (const skill of r.state.skills) {
      r.activateSkill(skill);
      assert.ok(r.state.board.some(c => c?.ornamentId === 'earth_owl'), `legacy toy survives ${skill}`);
      assert.ok(r.state.board.some(c => c?.festiveGear?.kind === 'garland'), `gear survives ${skill}`);
    }
    r.unstableTeleport(0);
    assert.ok(r.state.board.some(c => c?.ornamentId === 'earth_owl'), 'old ornament survives board replacement');
    assert.ok(r.state.board.some(c => c?.festiveGear?.kind === 'garland'), 'gear survives board replacement');

    // Greasy checks the first skull in each column: neither kind of seasonal
    // reward may be swallowed, but an ordinary tile still must be removed.
    r.state.board = Array.from({ length: 36 }, () => ({ type: 'sword' }));
    r.state.board[0] = { type: 'skull', skull: r.makeSkull(false, true, 23) };
    for (const idx of [12, 13, 14]) r.state.board[idx] = { type: 'skull', skull: r.makeSkull(false, false, 0) };
    r.state.board[18] = { type: 'ornament', ornamentId: 'earth_owl' };
    r.state.board[19] = { type: 'ornament', festiveGear: { kind: 'hat', classId: 'adventurer' } };
    r.applySpecialAbilities();
    assert.equal(r.state.board[18].ornamentId, 'earth_owl');
    assert.equal(r.state.board[19].festiveGear.kind, 'hat');
    assert.equal(r.state.board[20].type, 'empty', 'Greasy still removes ordinary cells');

    // Keep an intact checkpoint if a malformed gear payload is encountered.
    r.state.board[20] = { type: 'sword' };
    assert.equal(r.saveRun(), true);
    const saveKey = 'raid:magitech:activeRun';
    const goodSave = b.dom.window.localStorage.getItem(saveKey);
    for (const invalid of [
      { type: 'ornament', festiveGear: { kind: 'hat', classId: 'unknown' } },
      { type: 'ornament', festiveGear: { kind: 'cape', classId: 'adventurer' } },
      { type: 'ornament', festiveGear: { kind: 'hat', classId: 'adventurer', extra: true } },
      { type: 'ornament', ornamentId: 'earth_owl', festiveGear: { kind: 'hat', classId: 'adventurer' } },
      { type: 'sword', festiveGear: { kind: 'hat', classId: 'adventurer' } },
    ]) {
      r.state.board[19] = invalid;
      assert.equal(r.saveRun(), false, 'malformed payload is rejected');
      assert.equal(b.dom.window.localStorage.getItem(saveKey), goodSave, 'the last valid checkpoint is not overwritten');
    }
    assert.equal(r.resumeSavedRun('classic'), true);
    assert.ok(r.state.board.some(c => c?.festiveGear?.kind === 'hat'));

    // A cloud merge may have earned a pending hat on another device.
    const st = r.readSeasonalState();
    st.events['2026_new_year'].pilotHats.push('adventurer');
    b.dom.window.localStorage.setItem('raid:magitech:seasonal', JSON.stringify(st));
    const pending = findFestiveGear(b, 'hat');
    const turn = r.state.turn;
    assert.equal(r.claimOrnament(pending), true);
    assert.equal(r.state.turn, turn);
    assert.equal(r.readSeasonalState().events['2026_new_year'].pilotHats.filter(id => id === 'adventurer').length, 1);
    assert.equal(r.readSeasonalState().fortunes.unopened, 0, 'duplicate gear does not award an early cookie');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech #115: fire and freezing preserve seasonal cells and their pickup semantics across saves', async () => {
  const b = await openMagitech({ setup(w) { orbAnimationHarness(w, { reduced: true, webAnimations: false }); w.Math.random = () => 0; } });
  try {
    const r = b.raid;
    seedFestiveEvent(b);
    const skull = type => Object.assign(r.makeSkull(false, true, type), { atk: 3, def: 0, enteredTurn: -1 });
    r.state.board = Array.from({ length: 36 }, () => ({ type: 'sword' }));
    r.state.board[0] = { type: 'skull', skull: skull(7) }; // Flaming
    r.state.board[1] = { type: 'ornament', festiveGear: { kind: 'hat', classId: 'adventurer' } };
    r.state.board[6] = { type: 'ornament', festiveGear: { kind: 'garland', classId: 'adventurer' } };
    r.state.board[7] = { type: 'ornament', ornamentId: 'earth_owl' };
    r.applySpecialAbilities();
    for (const i of [1, 6, 7]) assert.ok(r.state.board[i].burn > 0, 'Flaming can affect either kind of seasonal cell');
    assert.equal(r.saveRun(), true, 'burning loot is a valid checkpoint');
    assert.equal(r.resumeSavedRun('classic'), true);
    let slot = findFestiveGear(b, 'hat');
    assert.ok(r.state.board[slot].burn > 0);
    const turn = r.state.turn, hp = r.state.hero.hp;
    assert.equal(r.claimOrnament(slot), true, 'burning loot is immediately tappable');
    assert.equal(r.state.turn, turn); assert.equal(r.state.hero.hp, hp);
    assert.equal(r.hasPilotSantaHat('Human'), true);
    r.state.board[0] = { type: 'sword' }; // remove Flaming so the following fire tick can finish
    r.endEnemyTurn();
    slot = findFestiveGear(b, 'garland');
    assert.ok(slot >= 0 && !r.state.board[slot].burn, 'the fire tick clears without destroying gear');
    let toy = r.state.board.find(c => c?.ornamentId === 'earth_owl');
    assert.ok(toy && !toy.burn, 'the fire tick also preserves a legacy ornament');

    // With all other candidates frozen, Freezing must select these two.
    r.state.board = Array.from({ length: 36 }, () => ({ type: 'sword', frozen: true }));
    r.state.board[0] = { type: 'skull', skull: skull(8) }; // Freezing
    r.state.board[1] = { type: 'ornament', festiveGear: { kind: 'garland', classId: 'adventurer' } };
    r.state.board[6] = { type: 'ornament', ornamentId: 'earth_owl' };
    r.applySpecialAbilities();
    assert.equal(r.state.board[1].frozen, true); assert.equal(r.state.board[6].frozen, true);
    assert.equal(r.saveRun(), true, 'frozen loot and its status are checkpointed');
    assert.equal(r.resumeSavedRun('classic'), true);
    slot = findFestiveGear(b, 'garland');
    const frozenTurn = r.state.turn;
    assert.equal(r.claimOrnament(slot), false, 'a frozen reward waits for the normal thaw');
    assert.equal(r.state.turn, frozenTurn); assert.equal(r.hasMechCardGarland('adventurer'), false);
    r.state.board[0] = { type: 'sword', frozen: true }; // remove Freezing before the next thaw
    r.endEnemyTurn();
    slot = findFestiveGear(b, 'garland');
    assert.ok(slot >= 0 && !r.state.board[slot].frozen);
    toy = r.state.board.find(c => c?.ornamentId === 'earth_owl');
    assert.ok(toy && !toy.frozen);
    assert.equal(r.saveRun(), true, 'thawed status fields also validate');
    const thawedTurn = r.state.turn;
    assert.equal(r.claimOrnament(slot), true);
    assert.equal(r.state.turn, thawedTurn); assert.equal(r.hasMechCardGarland('adventurer'), true);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech #115: a newly collected festive item interrupts a quick garage redraw with its pilot quote', async () => {
  const b = await openMagitech({ setup(w) { orbAnimationHarness(w, { reduced: true, webAnimations: false }); w.Math.random = () => 0; } });
  try {
    const r = b.raid, doc = b.dom.window.document;
    seedFestiveEvent(b);
    const st = r.readSeasonalState();
    st.events['2026_new_year'].surpriseShown = true;
    b.dom.window.localStorage.setItem('raid:magitech:seasonal', JSON.stringify(st));
    r.state.trophyRemaining = 30;
    killFestiveBoss(b);
    r.placeNewTiles({});
    assert.equal(r.saveRun(), true);
    const hatQuote = r.getFestiveGearQuote('adventurer', 'hat', false);
    assert.equal(r.showClassPicker(), true);
    assert.notEqual(doc.querySelector('#garage-comms-text').textContent, hatQuote, 'mere spawn has no pilot reaction');
    doc.querySelector('#picker-resume').click();
    assert.equal(r.claimOrnament(findFestiveGear(b, 'hat')), true);
    assert.equal(r.showClassPicker(), true);
    assert.equal(doc.querySelector('#garage-comms-text').textContent, hatQuote, 'returning within 25 seconds shows the new reaction');
    r.setLanguage('en');
    assert.equal(doc.querySelector('#garage-comms-text').textContent, r.getFestiveGearQuote('adventurer', 'hat', true));
    r.setLanguage('ru');
    doc.querySelector('#picker-resume').click();
    r.state.seasonalOrnamentKillsSinceDrop = 7;
    const slot = killFestiveBoss(b);
    assert.equal(r.state.board[slot]?.festiveGear?.kind, 'garland');
    assert.equal(r.claimOrnament(slot), true);
    assert.equal(r.showClassPicker(), true);
    assert.equal(doc.querySelector('#garage-comms-text').textContent, r.getFestiveGearQuote('adventurer', 'garland', false), 'a second pickup replaces the previous reaction');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech #115: cloud sync transports an unclaimed gear tile and awards it only after pickup on another device', async () => {
  const id = 88042, requests = [];
  let serverProfile = { class_levels: { adventurer: 1 }, class_configs: {}, achievements_progress: {}, classes_stats: {}, trophy_remaining: 0, active_runs: {} };
  const setup = device => w => {
    w.Math.random = () => 0;
    w.Telegram = { WebApp: {
      initData: 'user=%7B%22id%22%3A88042%2C%22first_name%22%3A%22Pilot%22%7D&auth_date=1700000000&hash=ok',
      initDataUnsafe: { user: { id, first_name: 'Pilot' } },
    } };
    w.fetch = async (url, init = {}) => {
      if (!String(url).endsWith('/api/raid/profile/sync')) return { ok: false, status: 404, async json() { return { ok: false }; } };
      const body = JSON.parse(init.body);
      requests.push({ device, body });
      const ev = body.seasonal?.events?.['2026_new_year'];
      const raw = body.active_runs?.classic?.raw;
      if (device === 'A' && ev?.items?.length === 20 && raw && JSON.parse(raw).state.board.some(c => c.festiveGear)) {
        serverProfile = body;
      } else if (device === 'B' && ev?.pilotHats?.includes('adventurer')) {
        serverProfile = body;
      }
      return { ok: true, status: 200, async json() { return { ok: true, profile: serverProfile }; } };
    };
  };
  let a = await openMagitech({ url: 'https://raid.test/?telegram=1&api=https://cloud.example', setup: setup('A') });
  try {
    await a.raid.syncCloudProfileNow();
    await until(() => !a.raid.getCloudQueue().profileDirty);
    seedFestiveEvent(a, { key: magitechAccountKey(id, 'raid:seasonal') });
    // Easy has no trophy sync, so the seasonal kill itself must still queue
    // cloud quest progress even though the gear has not yet been claimed.
    a.raid.state.difficulty = 0;
    a.raid.state.trophyRemaining = 30;
    const slot = killFestiveBoss(a);
    assert.equal(a.raid.state.board[slot].festiveGear.kind, 'hat');
    assert.equal(a.raid.getCloudQueue().profileDirty, true, 'a special kill queues seasonal quest progress');
    assert.equal(a.raid.saveRun(), true);
    await until(() => requests.some(req => req.device === 'A' && req.body.seasonal?.events?.['2026_new_year']?.items?.length === 20 && req.body.active_runs?.classic?.raw && JSON.parse(req.body.active_runs.classic.raw).state.board.some(c => c.festiveGear)), 10000);
    const uploaded = requests.find(req => req.device === 'A' && req.body.active_runs?.classic?.raw && JSON.parse(req.body.active_runs.classic.raw).state.board.some(c => c.festiveGear));
    assert.deepEqual(uploaded.body.seasonal.events['2026_new_year'].pilotHats, [], 'the cloud collection has no award at spawn');
    assert.ok(JSON.parse(uploaded.body.active_runs.classic.raw).state.board.some(c => c.festiveGear?.kind === 'hat'), 'the cloud checkpoint holds the physical tile');
    assert.deepEqual(a.errors, []);
  } finally { a.dom.window.close(); }

  const b = await openMagitech({ start: false, url: 'https://raid.test/?telegram=1&api=https://cloud.example', setup: setup('B') });
  try {
    await b.raid.syncCloudProfileNow();
    await until(() => b.raid.readSeasonalState().events['2026_new_year'].items.length === 20 && b.raid.savedRunsList().some(run => run.mode === 'classic'));
    assert.equal(b.raid.resumeSavedRun('classic'), true);
    const slot = findFestiveGear(b, 'hat');
    assert.ok(slot >= 0, 'the second device restores the unclaimed tile from cloud');
    assert.equal(b.raid.hasPilotSantaHat('Human'), false);
    assert.equal(b.raid.claimOrnament(slot), true);
    assert.equal(b.raid.hasPilotSantaHat('Human'), true);
    await b.raid.syncCloudProfileNow();
    await until(() => requests.some(req => req.device === 'B' && req.body.seasonal?.events?.['2026_new_year']?.pilotHats?.includes('adventurer')));
    const uploaded = [...requests].reverse().find(req => req.device === 'B' && req.body.seasonal?.events?.['2026_new_year']?.pilotHats?.includes('adventurer'));
    assert.ok(!JSON.parse(uploaded.body.active_runs.classic.raw).state.board.some(c => c.festiveGear?.kind === 'hat'), 'the claimed tile is removed from the synced checkpoint');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech #393 follow-up: tilesCleared accumulates across non-milestone short chains so the 120-tile garland lights', async () => {
  const b = await openMagitech();
  try {
    // Put the seasonal event into the active stage with a clean cumulative state.
    // This isolates the tilesCleared counter, which gates the pillars_conduits
    // garland zone at >= 120. A per-chain thrash guard must still persist the
    // cumulative counter to storage on every call, otherwise the accumulation is
    // discarded on the next readSeasonalState() and the zone can never light.
    // Write directly to the prefixed storage key (matches the readSeasonalState
    // round-trip and the file's existing direct-localStorage convention).
    const st = b.raid.readSeasonalState();
    const ev = st.events['2026_new_year'];
    ev.stage = 'active';
    ev.stats.maxChain = 0;
    ev.stats.chains5Plus = 0;
    ev.stats.tilesCleared = 0;
    b.dom.window.localStorage.setItem('raid:magitech:seasonal', JSON.stringify(st));

    // 40 short chains of 3 tiles => 120 tilesCleared. Chain 1 sets maxChain=3
    // (a milestone, persisted); chains 2..39 are non-milestones (no new max,
    // no 5+ chain, no garland), so only the always-persist path keeps the
    // counter climbing. Chain 40 crosses the 120-tile garland gate.
    for (let k = 0; k < 40; k++) b.raid.onSeasonalChainResolved(3);

    const after = b.raid.readSeasonalState().events['2026_new_year'];
    assert.equal(after.stats.tilesCleared, 120, 'tilesCleared accumulates across non-milestone short chains (persisted every call)');
    assert.equal(after.stats.chains5Plus, 0, 'short chains below 5 do not increment chains5Plus');
    assert.equal(after.stats.maxChain, 3, 'short chains below the current max do not lower maxChain');
    const zone = b.raid.getGarlandZoneStatus(after).zones.find(z => z.id === 'pillars_conduits');
    assert.equal(zone.lit, true, 'pillars_conduits lights once tilesCleared reaches 120');

    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('magitech stats modal: popup never leaks across modals, works in Shop/Upgrade summary, and translates live; ornaments, wardrobe Escape/Back, music toggles & legacy blade i18n stay safe', async () => {
  // 1. Telegram BackButton + Wardrobe + Callsign Escape layering + Garage battle-music toggle isolation
  const stub = raidTelegramStub();
  const tgBrowser = await openMagitech({ url: telegramRaidUrl, start: false, setup(window) { window.Telegram = { WebApp: stub.tg }; } });
  try {
    const win = tgBrowser.dom.window, doc = win.document;
    if (doc.querySelector('#updates-modal')?.classList.contains('show')) {
      doc.querySelector('#updates-close')?.click();
    }
    let playCount = 0;
    const track = doc.querySelector('#raid-intro-music');
    let trackPaused = true;
    Object.defineProperty(track, 'paused', { configurable: true, get: () => trackPaused });
    track.play = () => { playCount++; trackPaused = false; return Promise.resolve(); };
    track.pause = () => { trackPaused = true; };

    // Turning OFF battle music while in Garage must NOT start Garage menu music:
    playCount = 0;
    trackPaused = true;
    const battleToggle = doc.querySelector('#garage-battle-music-on');
    battleToggle.checked = false;
    battleToggle.dispatchEvent(new win.Event('change', { bubbles: true }));
    assert.equal(playCount, 0, 'disabling battle music in Garage never starts Garage menu music');

    // With menu music OFF, turning ON battle music in Garage unlocks battle music for the next run without playing Garage music:
    const menuToggle = doc.querySelector('#garage-menu-music-on');
    menuToggle.checked = false;
    menuToggle.dispatchEvent(new win.Event('change', { bubbles: true }));
    playCount = 0;
    battleToggle.checked = true;
    battleToggle.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
    assert.equal(playCount, 0, 'enabling battle music in Garage keeps muted Garage silent');

    // Wardrobe modal toggles Telegram BackButton and keeps open when Escape dismisses Callsign modal above it:
    doc.querySelector('#picker-wardrobe').click();
    assert.equal(doc.querySelector('#advent-modal').classList.contains('show'), true);
    assert.equal(stub.tg.BackButton.isVisible, true, 'opening Wardrobe in Garage enables Telegram BackButton');

    tgBrowser.raid.openCallsignModal();
    assert.equal(doc.querySelector('#callsign-modal').classList.contains('show'), true);
    doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    assert.equal(doc.querySelector('#callsign-modal').classList.contains('show'), false, 'Escape closes Callsign modal');
    assert.equal(doc.querySelector('#advent-modal').classList.contains('show'), true, 'Escape does not close Wardrobe underneath Callsign');

    stub.back();
    assert.equal(doc.querySelector('#advent-modal').classList.contains('show'), false, 'Telegram Back closes Wardrobe');
    assert.equal(stub.tg.BackButton.isVisible, false, 'closing Wardrobe at Garage root hides Telegram BackButton');
    assert.deepEqual(tgBrowser.errors, []);
  } finally { tgBrowser.dom.window.close(); }

  // 2. Combat #stats-info-modal lifecycle, Shop Character summary, live language switch, legacy blade i18n, and ornament protection
  const b = await openMagitech({ seed: 5053 });
  try {
    const doc = b.dom.window.document;
    const r = b.raid;
    const modal = doc.querySelector('#modal');
    r.state.classConfig = { ...r.state.classConfig, perks: ['Unexpected'], flaws: ['Confused'] };

    // Before ever opening stats, Shop -> Character summary info triggers work, translate live, and close cleanly on Android Back:
    r.state.equipment[0].name = 'Ржавый клинок «Искра»';
    r.state.hero.gold = 100;
    r.checkGoldBox();
    doc.querySelector('#modal-body .reward-toolbar .btn').click();
    const shopPilotBtn = doc.querySelector('#modal-body #equipment-summary [data-stats-info="pilot"]');
    assert.ok(shopPilotBtn, 'Shop Character summary renders pilot info button');
    assert.ok(shopPilotBtn.querySelector('.stats-pilot-desc') && shopPilotBtn.querySelector('.stats-info-glyph'), 'pilot glyph sits outside line-clamped text');
    shopPilotBtn.click();
    assert.ok(modal.querySelector('#stats-info-modal'), 'pilot info popup opens inside Shop Character summary');

    // Switch language to EN while #stats-info-modal is open inside Shop Character summary:
    r.setLanguage('en');
    assert.ok(modal.querySelector('#stats-info-modal'), 'info popup stays open across language switch');
    assert.doesNotMatch(modal.querySelector('#stats-info-modal').textContent, /[А-Яа-яЁё]/, 'live-refreshed info popup has zero Cyrillic in EN');
    doc.querySelector('#modal .stats-tab[data-stats-tab="gear"]').click();
    assert.match(doc.querySelector('#modal-body #equipment-summary').textContent, /Steel Blade "Spark"/, 'legacy pre-#373 weapon base name translates cleanly in EN');
    r.setLanguage('ru');

    // Android Back dismisses #stats-info-modal first without closing Shop:
    assert.equal(r.handleAndroidBack(), true, 'Android Back handles open #stats-info-modal');
    assert.equal(modal.querySelector('#stats-info-modal'), null, 'Android Back removes #stats-info-modal');
    assert.equal(r.state.pendingModal, 'gold', 'Shop modal stays open underneath');
    doc.querySelector('#modal-body .reward-toolbar .btn').click();
    doc.querySelector('#modal .shop-item').click();
    await until(() => !r.state.pendingModal);

    // Opening stats -> info -> modal-x-close (closeModal) must never leak #stats-info-modal into next modal:
    doc.querySelector('#stats-btn').click();
    doc.querySelector('#modal [data-stats-info="pilot"]').click();
    assert.ok(modal.querySelector('#stats-info-modal'));
    doc.querySelector('#modal-x-close').click();
    assert.equal(modal.querySelector('#stats-info-modal'), null, 'closeModal removes #stats-info-modal');
    await until(() => !r.state.pendingModal);
    r.state.upgradeBar = 100;
    r.checkUpgradeBar();
    assert.equal(modal.querySelector('#stats-info-modal'), null, 'subsequent Upgrade modal has no leaked #stats-info-modal');
    doc.querySelector('#modal .lv-card').click();
    await until(() => !r.state.pendingModal);

    // Seasonal board ornament survives board-clearing skills and special enemy rewrites:
    r.state.skills = ['fireball', 'slash', 'hack', 'haste'];
    r.state.skillCooldowns = { fireball: 0, slash: 0, hack: 0, haste: 0 };
    r.state.board[14] = { type: 'ornament', ornamentId: 'earth_owl', isArtifact: true };
    for (const sk of ['fireball', 'slash', 'hack', 'haste']) {
      r.activateSkill(sk);
      const found = r.state.board.find(c => c && c.type === 'ornament' && c.ornamentId === 'earth_owl');
      assert.ok(found && !found.matched, `ornament survives skill ${sk}`);
    }
    r.unstableTeleport(0);
    const afterUnstable = r.state.board.find(c => c && c.type === 'ornament' && c.ornamentId === 'earth_owl');
    assert.ok(afterUnstable && !afterUnstable.matched, 'ornament survives unstableTeleport');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});







test('magitech: saved beer targets keep their run but show the current pilot callsign', async () => {
  const fixture = JSON.parse(require('node:fs').readFileSync(require('node:path').join(root, 'raid_data/leaderboard_runs_v1.json'), 'utf8')).categories[1][0];
  for (const [targetId, expectedName] of [[-10000000001, 'Пилот #5839'], [-1000001111, 'Настоящий игрок']]) {
    let b = await openMagitech({ start: false });
    try {
      const entry = { ...fixture, tg_id: targetId, history_id: 'old-target',
        display_name: targetId === -10000000001 ? 'Старый позывной' : 'Настоящий игрок', challengeable: true };
      b.raid.startBeerChallengeFromEntry(entry, 1);
      b.raid.state.turn = 17;
      assert.equal(b.raid.saveRun(), true);
      const stored = b.raid.collectLocalActiveRuns().beer.raw;
      const original = JSON.parse(stored);
      assert.equal(original.beerChallenge.targetName, entry.display_name);
      const saved = raidStorage(b.dom.window);
      b.dom.window.close();
      b = await openMagitech({ saved, start: false });
      const info = b.raid.savedRunInfo('beer');
      assert.equal(info.beerChallenge.targetName, expectedName);
      assert.equal(b.raid.collectLocalActiveRuns().beer.raw, stored, 'reading a checkpoint never rewrites it');
      assert.equal(b.raid.resumeSavedRun('beer'), true);
      assert.equal(b.raid.state.beerChallenge.targetName, expectedName);
      assert.equal(b.raid.state.beerChallenge.targetTgId, targetId);
      assert.equal(b.raid.state.beerChallenge.targetHistoryId, 'old-target');
      assert.equal(b.raid.state.seed, fixture.seed);
      assert.equal(b.raid.state.turn, 17);
      assert.deepEqual(Array.from(b.raid.state.rngSeeds), original.rng);
      assert.deepEqual(JSON.parse(JSON.stringify(b.raid.state.beerChallenge.specialRoster)), fixture.special_roster);
      assert.deepEqual(b.errors, []);
    } finally { b.dom.window.close(); }
  }
});

test('magitech: mixed leaderboard entry launches and completes an ordinary beer challenge', async () => {
  const fixture = JSON.parse(require('node:fs').readFileSync(require('node:path').join(root, 'raid_data/leaderboard_runs_v1.json'), 'utf8')).categories[1][0];
  const entry = {
    ...fixture, rank: 1, tg_id: -10000000001, history_id: 'run-20261207-1-00',
    display_name: 'Пилот #5839', username: '', finished_at: 1796644800000,
    challengeable: true, beaten_count: 0, beaten_by_me: false, badge: '', title: '', is_me: false,
  };
  const human = { ...entry, rank: 2, tg_id: 77701, history_id: 'human-run', display_name: 'Алиса' };
  const calls = [];
  const mockFetch = async (url, init = {}) => {
    const u = String(url), body = init.body ? JSON.parse(init.body) : null;
    calls.push({ url: u, body });
    if (u.includes('/api/raid/leaderboard')) return {
      ok: true, status: 200, json: async () => ({ ok: true, category: 1, period: 'day', total_players: 2, entries: [entry, human] }),
    };
    if (u.includes('/api/raid/challenges/submit')) return {
      ok: true, status: 200, json: async () => ({ ok: true, beaten: true, already_beaten: false, margin: body.score - entry.score, week_key: '2026-W50' }),
    };
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };
  const b = await openMagitech({
    start: false,
    url: 'https://raid.test/lunapark-raid-magitech.html?api=https://api.example.test',
    setup(win) {
      win.Telegram = { WebApp: { initData: 'user=%7B%22id%22%3A9001%7D&hash=ok', ready() {}, expand() {} } };
      win.fetch = mockFetch;
    },
  });
  try {
    const r = b.raid, doc = b.dom.window.document;
    r.newGame(11111); assert.equal(r.saveRun(), true);
    const classic = r.collectLocalActiveRuns().classic;
    doc.querySelector('#history-type').value = '1';
    doc.querySelector('#history-section').value = 'leaderboard';
    r.openRunHistory();
    await until(() => doc.querySelectorAll('.lb-row .lb-beer-btn').length === 2);
    const cards = [...doc.querySelectorAll('.lb-row')];
    assert.equal(cards[0].className, cards[1].className, 'both kinds of entry use the same card');
    assert.match(cards[0].textContent, /Пилот #5839/);
    assert.match(cards[0].querySelector('.lb-beer-btn').textContent, /Лучше/);
    cards[0].querySelector('.lb-beer-btn').click();
    assert.equal(r.state.beerChallenge.targetTgId, entry.tg_id);
    assert.equal(r.state.beerChallenge.targetHistoryId, entry.history_id);
    assert.equal(r.state.seed, fixture.seed);
    assert.equal(r.state.classId, fixture.class_id);
    assert.equal(r.state.difficulty, fixture.difficulty);
    assert.equal(doc.documentElement.dataset.raidRegion, fixture.region);
    assert.deepEqual(JSON.parse(JSON.stringify(r.state.classConfig)), fixture.class_config);
    assert.deepEqual(JSON.parse(JSON.stringify(r.state.beerChallenge.specialRoster)), fixture.special_roster);
    assert.deepEqual(Array.from({ length: 2 }, () => r.makeSkull(false, true).type), fixture.special_roster.slice(0, 2));

    r.state.turn = 17;
    assert.equal(r.saveRun(), true);
    assert.equal(r.collectLocalActiveRuns().classic.history_id, classic.history_id, 'classic slot remains separate');
    r.showClassPicker();
    assert.equal(r.resumeSavedRun('beer'), true);
    assert.equal(r.state.beerChallenge.targetTgId, entry.tg_id, 'negative target survives saving');
    assert.equal(r.state.beerChallenge.targetHistoryId, entry.history_id);
    assert.deepEqual(Array.from({ length: 2 }, () => r.makeSkull(false, true).type), fixture.special_roster.slice(2, 4));

    // Finish the actual challenge/game-over flow. Test-only state makes the
    // score winning; the real card must submit it automatically, not as a run.
    r.state.hero.xpLevelCum = entry.score + 500;
    endBuiltRaid(r);
    await until(() => calls.some(call => call.url.includes('/api/raid/challenges/submit')));
    const sent = calls.find(call => call.url.includes('/api/raid/challenges/submit')).body;
    assert.equal(sent.target_tg_id, entry.tg_id);
    assert.equal(sent.target_history_id, entry.history_id);
    assert.ok(sent.score > entry.score);
    assert.equal(calls.some(call => call.url.includes('/api/raid/runs')), false);
    await until(() => /Победа засчитана/.test(doc.querySelector('#gbc-status')?.textContent || ''));
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

// A mutable UTC clock exercises date changes in the *same* running WebView,
// including visibility refresh, without waiting for actual midnight.
function mutableAdventClock(win, initial) {
  const RealDate = win.Date;
  let clock = Date.parse(initial);
  win.Date = class extends RealDate {
    constructor(...args) { super(...(args.length ? args : [clock])); }
    static now() { return clock; }
  };
  return iso => {
    clock = Date.parse(iso);
    win.document.dispatchEvent(new win.Event('visibilitychange'));
  };
}

for (const lang of ['ru', 'en']) test(`seasonal Advent rules: future cached rewards stay hidden until their month in ${lang}`, async () => {
  const { manifest, packs } = wardrobeRewardFixtures();
  let setNow;
  const before = {
    // December items are genuinely usable in December, so every tab exists
    // only because of them; the future January/February picks stay hidden
    // (and inactive) until their month arrives.
    unlocked: ['frame_polaris', 'ribbon_glacier_blue', 'ribbon_blizzard_drift', 'frame_frost', 'ribbon_frost', 'trail_sparkler', 'title_polar_tactician'],
    equipped: { frame: 'frame_polaris', ribbon: 'ribbon_glacier_blue' },
  };
  const b = await openMagitech({
    start: false,
    saved: {
      [magitechKey('raid:cosmetics:v1')]: JSON.stringify(before),
      'raid:adventPack:v2': JSON.stringify({ savedAt: Date.parse('2026-12-06T12:00:00Z'), months: manifest.months, packs }),
    },
    setup(w) { setNow = mutableAdventClock(w, '2026-12-06T12:00:00Z'); w.fetch = () => Promise.reject(new Error('offline')); },
  });
  const doc = b.dom.window.document, r = b.raid;
  try {
    r.setLanguage(lang);
    assert.equal(r.getAdventMonths().length, 3, 'the future packs really are cached');
    r.openAdventModal('wardrobe');
    assert.ok(doc.querySelector('[data-frame-id="frame_frost"]'), 'a December frame is usable in December');
    assert.equal(doc.querySelector('[data-frame-id="frame_polaris"]'), null);
    assert.equal(doc.querySelector('[data-frame-id="frame_ice_facet"]'), null);
    assert.equal(r.getActiveCosmeticsState().equipped.frame, '', 'even pre-existing future picks are inactive');
    assert.equal(r.equipCosmetic('frame', 'frame_polaris'), false);
    wardrobeTabByLabel(doc, /Дуга и след|Arc & trail/);
    assert.equal(doc.querySelector('[data-cosmetic-id="ribbon_blizzard_drift"]'), null);
    assert.equal(doc.querySelector('[data-cosmetic-id="ribbon_glacier_blue"]'), null);
    assert.ok(doc.querySelector('[data-cosmetic-id="trail_sparkler"]'), 'independent tree rewards are unaffected');
    wardrobeTabByLabel(doc, /Значки|Badges/);
    assert.equal(doc.querySelector('[data-cosmetic-id="title_polar_light"]'), null);
    assert.equal(doc.querySelector('[data-cosmetic-id="title_facet_cutter"]'), null);
    assert.ok(doc.querySelector('[data-cosmetic-id="title_polar_tactician"]'), 'a December title is usable in December');
    r.closeAdventModal();
    r.openAdventModal('contract');
    assert.equal(doc.querySelector('#advent-month-next').disabled, true, 'calendar does not leak a future pack either');
    r.closeAdventModal();

    setNow('2027-01-01T00:00:00Z');
    r.openAdventModal('wardrobe');
    wardrobeTabByLabel(doc, /Рамки|Frames/);
    assert.ok(doc.querySelector('[data-frame-id="frame_polaris"]'));
    assert.equal(doc.querySelector('[data-frame-id="frame_ice_facet"]'), null);
    assert.equal(r.getActiveCosmeticsState().equipped.frame, 'frame_polaris');
    wardrobeTabByLabel(doc, /Дуга и след|Arc & trail/);
    assert.ok(doc.querySelector('[data-cosmetic-id="ribbon_blizzard_drift"]'));
    assert.equal(doc.querySelector('[data-cosmetic-id="ribbon_glacier_blue"]'), null);
    assert.equal(r.getActiveCosmeticsState().equipped.ribbon, '');

    setNow('2027-02-01T00:00:00Z');
    wardrobeTabByLabel(doc, /Дуга и след|Arc & trail/);
    assert.ok(doc.querySelector('[data-cosmetic-id="ribbon_glacier_blue"]'));
    assert.equal(r.getActiveCosmeticsState().equipped.ribbon, 'ribbon_glacier_blue');
    assert.ok(r.readCosmeticsState().unlocked.includes('frame_polaris'), 'hiding never deletes the item');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('seasonal Advent rules: a player chooses once, archives without loss and returns in each reward month', async () => {
  const { manifest, packs } = wardrobeRewardFixtures();
  let setNow;
  const cos = {
    unlocked: ['snow_garage', 'frame_polaris', 'frame_ice_facet', 'badge_polar_flare', 'title_facet_cutter',
      'ribbon_frost', 'ribbon_blizzard_drift', 'ribbon_glacier_blue', 'trail_sparkler'],
    equipped: {
      ribbon: 'ribbon_frost', badge: 'badge_polar_flare', title: 'title_facet_cutter', trail: 'trail_sparkler', snow: true,
      frames: { arena: { id: 'frame_polaris', on: true }, hud: { id: 'frame_ice_facet', on: true } },
    },
  };
  const b = await openMagitech({
    start: false,
    saved: {
      [magitechKey('raid:cosmetics:v1')]: JSON.stringify(cos),
      'raid:adventPack:v2': JSON.stringify({ savedAt: Date.parse('2027-02-26T12:00:00Z'), months: manifest.months, packs }),
    },
    setup(w) {
      setNow = mutableAdventClock(w, '2027-02-26T12:00:00Z');
      w.fetch = () => Promise.reject(new Error('offline'));
      w.HTMLCanvasElement.prototype.getContext = () => ({ setTransform() {}, clearRect() {}, beginPath() {}, moveTo() {}, arc() {}, fill() {} });
    },
  });
  const doc = b.dom.window.document, r = b.raid, root = doc.documentElement;
  try {
    r.openAdventModal('wardrobe');
    const select = doc.querySelector('#wardrobe-souvenir-select');
    const confirm = doc.querySelector('#wardrobe-souvenir-confirm');
    assert.ok(select && confirm);
    assert.equal(confirm.disabled, true);
    assert.ok(select.querySelector('option[value="ribbon_frost"]'));
    assert.ok(select.querySelector('option[value="snow_garage"]'), 'Advent snowfall is an earned selectable reward');
    assert.equal(select.querySelector('option[value="trail_sparkler"]'), null, 'tree events do not enter the season choice');
    assert.match(doc.querySelector('.wardrobe-souvenir').textContent, /выбор окончательный/i);
    select.value = 'ribbon_frost';
    select.dispatchEvent(new b.dom.window.Event('change', { bubbles: true }));
    assert.equal(confirm.disabled, false);
    confirm.click();
    assert.equal(r.readCosmeticsState().souvenirs['2027-winter'].id, 'ribbon_frost');
    assert.equal(r.chooseAdventSouvenir('frame_polaris').reason, 'already_chosen');
    assert.match(doc.querySelector('.wardrobe-souvenir').textContent, /сувенир выбран/i);
    assert.equal(doc.querySelector('#wardrobe-souvenir-select'), null, 'the choice cannot be changed');

    setNow('2027-03-04T23:59:59Z');
    assert.equal(r.getActiveCosmeticsState().equipped.frames.hud.id, 'frame_ice_facet', 'outgoing season stays active through transition');
    setNow('2027-03-05T00:00:00Z');
    const archived = r.getActiveCosmeticsState();
    assert.equal(archived.equipped.ribbon, 'ribbon_frost', 'the chosen souvenir is wearable year-round');
    assert.equal(archived.equipped.frames.arena.id, '');
    assert.equal(archived.equipped.frames.hud.id, '');
    assert.equal(archived.equipped.badge, '');
    assert.equal(archived.equipped.title, '');
    assert.equal(archived.equipped.snow, false);
    // Ёлка кончилась 1 февраля: след ушёл в архив сам, поэтому в бою его нет.
    assert.equal(archived.equipped.trail, '', 'the tree event is over: its trail waits in the tree archive');
    assert.equal(root.dataset.cosmeticFrameArena, undefined, 'already-painted CSS is refreshed at the date change');
    assert.equal(r.getEquippedTrailConfig(), null, 'the archived tree trail is not painted in combat');
    assert.match(doc.querySelector('#wardrobe-tree-souvenir-open')?.textContent || '', /Выбрать сувенир/);
    assert.ok(r.getEquippedRibbonPalette());
    assert.equal(r.equipCosmetic('badge', 'badge_polar_flare'), false);
    assert.equal(r.setSurfaceFrame('arena', { id: 'frame_polaris' }), false);
    assert.equal(r.chooseAdventSouvenir('frame_polaris').reason, 'outside_transition');
    assert.equal(r.readCosmeticsState().equipped.frames.hud.id, 'frame_ice_facet', 'stored equipment is not erased');
    assert.equal(r.readCosmeticsState().unlocked.length, cos.unlocked.length, 'none of the rewards was taken away');
    // Past the transition the winter frames are archived and leave the
    // Wardrobe entirely (in both languages); only the souvenir stays.
    assert.equal([...doc.querySelectorAll('.wardrobe-tab')].some(t => /Рамки|Frames/.test(t.textContent)), false,
      'no frames tab while every owned frame is archived');
    assertNoWardrobeChip(doc, 'frame_polaris');
    assertNoWardrobeChip(doc, 'frame_ice_facet');
    r.setLanguage('en');
    assertNoWardrobeChip(doc, 'frame_polaris');
    r.setLanguage('ru');
    wardrobeTabByLabel(doc, /Дуга и след/);
    assert.match(doc.querySelector('[data-cosmetic-id="ribbon_frost"]').textContent, /Сувенир/);
    assertNoWardrobeChip(doc, 'ribbon_blizzard_drift');
    // Сувенир ёлки: окно без срока, выбор пишется в запись уборки и делает след носимым.
    doc.querySelector('#wardrobe-tree-souvenir-open').click();
    assert.match(doc.querySelector('#advent-modal-title').textContent, /Ёлка · сувенир события/);
    const treePick = doc.querySelector('.wardrobe-tree-souvenir-options .btn');
    assert.match(treePick.textContent, /Выбрать: /);
    treePick.click();
    assert.match(doc.querySelector('#advent-body').textContent, /Выбрано: .*Выбор окончательный/);
    const treeRetire = JSON.parse(b.dom.window.localStorage.getItem(magitechKey('raid:seasonal'))).treeRetire;
    assert.equal(treeRetire.souvenirId, 'trail_sparkler', 'the tree keepsake is stored in the retire record');
    assert.deepEqual(treeRetire.archivedTrails, []);
    doc.getElementById('wardrobe-tree-souvenir-close').click();
    assert.equal(doc.getElementById('wardrobe-tree-souvenir-open'), null, 'the window is gone once the keepsake is picked');

    setNow('2027-12-01T00:00:00Z');
    let active = r.getActiveCosmeticsState();
    assert.equal(active.equipped.snow, true, 'December reward returns on December 1');
    assert.equal(active.equipped.frames.arena.id, '', 'January reward waits for January');
    assert.equal(active.equipped.frames.hud.id, '', 'February reward waits for February');
    assert.equal(active.equipped.badge, '');
    setNow('2028-01-01T00:00:00Z');
    active = r.getActiveCosmeticsState();
    assert.equal(active.equipped.frames.arena.id, 'frame_polaris');
    assert.equal(active.equipped.badge, 'badge_polar_flare');
    assert.equal(active.equipped.frames.hud.id, '');
    assert.equal(active.equipped.title, '');
    setNow('2028-02-01T00:00:00Z');
    active = r.getActiveCosmeticsState();
    assert.equal(active.equipped.frames.hud.id, 'frame_ice_facet');
    assert.equal(active.equipped.title, 'title_facet_cutter');
    assert.equal(root.dataset.cosmeticFrameHud, 'frame_ice_facet');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('seasonal Advent rules: all four UTC transition boundaries and leap years', async () => {
  const b = await openMagitech({ start: false, setup(w) { wardrobeClock(w, '2026-12-06T12:00:00Z'); } });
  try {
    const r = b.raid, D = b.dom.window.Date;
    const t = iso => r.getAdventTransition(new D(`${iso}T12:00:00Z`));
    for (const [before, first, last, after, cycle, month, from, to] of [
      ['2027-02-25', '2027-02-26', '2027-03-04', '2027-03-05', '2027-winter', '2027-02', '2027-02-26', '2027-03-04'],
      ['2028-02-26', '2028-02-27', '2028-03-04', '2028-03-05', '2028-winter', '2028-02', '2028-02-27', '2028-03-04'],
      ['2027-05-28', '2027-05-29', '2027-06-04', '2027-06-05', '2027-spring', '2027-05', '2027-05-29', '2027-06-04'],
      ['2027-08-28', '2027-08-29', '2027-09-04', '2027-09-05', '2027-summer', '2027-08', '2027-08-29', '2027-09-04'],
      ['2027-11-27', '2027-11-28', '2027-12-04', '2027-12-05', '2027-autumn', '2027-11', '2027-11-28', '2027-12-04'],
    ]) {
      assert.equal(t(before), null, `before ${cycle}`);
      for (const date of [first, last]) {
        const v = t(date);
        assert.deepEqual([v.cycle, v.monthId, v.from, v.to], [cycle, month, from, to]);
      }
      assert.equal(t(after), null, `after ${cycle}`);
    }
    const available = (id, iso) => r.isAdventCosmeticAvailable(id, {}, new D(`${iso}T12:00:00Z`));
    assert.equal(available('frame_polaris', '2026-12-31'), false);
    assert.equal(available('frame_polaris', '2027-01-01'), true);
    assert.equal(available('frame_polaris', '2027-03-04'), true);
    assert.equal(available('frame_polaris', '2027-03-05'), false);
    assert.equal(available('frame_polaris', '2027-12-31'), false);
    assert.equal(available('frame_polaris', '2028-01-01'), true);
    assert.equal(available('trail_sparkler', '2027-06-01'), true, 'independent event reward');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('seasonal Advent rules: transition catch-up is sequential, only last month and stops after the week', async () => {
  const { manifest, packs } = wardrobeRewardFixtures();
  let setNow;
  const march = {
    id: '2027-03', from: '2027-03-01', to: '2027-03-31', season: 'spring', label: 'Весна',
    rewards: Array.from({ length: 25 }, (_, i) => ({ day: i + 1, kind: 'trophy', id: 'capsule', icon: '🎁' })),
    strings: { ru: { label: 'Весна', modalTitle: 'Март', days: {} }, en: { label: 'Spring', days: {} } },
  };
  manifest.months.push({ id: march.id, from: march.from, to: march.to, season: 'spring', label: march.label, pack: '2027-03.json' });
  packs['2027-03'] = march;
  const day = (claimed = false) => ({ completed: true, bestTurn: 60, claimed, claimedAt: claimed ? 1000 : 0 });
  const b = await openMagitech({
    start: false,
    saved: {
      'raid:adventPack:v2': JSON.stringify({ savedAt: Date.parse('2027-03-02T12:00:00Z'), months: manifest.months, packs }),
      [magitechKey('raid:advent:v2')]: JSON.stringify({ events: {
        '2027-01': { days: { '25': day() } },
        '2027-02': { days: { '1': day(true), '2': day(), '3': day(), '25': day() } },
      }, dailyBest: {} }),
    },
    setup(w) { setNow = mutableAdventClock(w, '2027-03-02T12:00:00Z'); w.fetch = () => Promise.reject(new Error('offline')); },
  });
  const doc = b.dom.window.document, r = b.raid;
  try {
    const feb = r.getAdventMonths().find(m => m.id === '2027-02');
    const jan = r.getAdventMonths().find(m => m.id === '2027-01');
    assert.equal(r.getAdventDayAccess(2, feb).allowed, true);
    assert.equal(r.getAdventDayAccess(3, feb).reason, 'sequence');
    assert.equal(r.getAdventDayAccess(25, feb).next, 2);
    assert.equal(r.getAdventDayAccess(25, jan).reason, 'closed');
    assert.equal(r.claimAdventDay(25, '2027-01').reason, 'closed');
    assert.equal(r.claimAdventDay(25, '2027-02').reason, 'sequence');
    r.openAdventModal('contract', 2);
    assert.equal(r.getAdventMonth().id, '2027-03');
    doc.querySelector('[data-catchup]').click();
    assert.equal(r.getAdventMonth().id, '2027-02');
    doc.querySelector('.advent-cell[data-day="2"]').click();
    assert.match(doc.querySelector('.ahc-meta h4').textContent, /2027-02-02/, 'February 2 never becomes March 2');
    assert.ok(doc.querySelector('.advent-cell[data-day="2"] .ac-catchup'));
    assert.ok(doc.querySelector('.advent-cell[data-day="3"].is-sequence'));
    assert.ok(doc.querySelector('#advent-claim-btn'));
    doc.querySelector('#advent-claim-btn').click();
    assert.equal(r.readAdventState().events['2027-02'].days['2'].claimed, true);
    assert.equal(r.getAdventDayAccess(3, feb).allowed, true, 'claiming the first opens the next');
    assert.equal(r.getAdventDayAccess(25, feb).next, 3);
    assert.ok(r.readCosmeticsState().unlocked.includes('frame_ice_facet'));
    setNow('2027-03-05T00:00:00Z');
    assert.equal(r.getAdventDayAccess(3, feb).reason, 'closed');
    assert.equal(r.claimAdventDay(3, '2027-02').reason, 'closed');
    assert.equal(r.readAdventState().events['2027-02'].days['3'].completed, true, 'unclaimed progress is still archived');
    assert.equal(r.readAdventState().events['2027-01'].days['25'].completed, true);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('seasonal Advent rules: stale offline packs replace four trails, preserve old rewards and never auto-select the finale', async () => {
  const { manifest, packs } = wardrobeRewardFixtures();
  const fixes = require('./content/advent/reward_fixes.json');
  const old = JSON.parse(JSON.stringify(packs));
  for (const [month, days] of Object.entries(fixes)) {
    for (const [day, fix] of Object.entries(days)) {
      const reward = old[month].rewards[Number(day) - 1];
      reward.kind = 'trail'; reward.id = fix.old; reward.icon = '🎇'; reward.unlocks = [fix.old];
      for (const lang of ['ru', 'en']) {
        old[month].strings[lang].days[day] = 'OLD FINGER TRAIL';
        old[month].strings[lang].rewards[fix.old] = 'OLD TRAIL';
        delete old[month].strings[lang].rewards[fix.id];
      }
    }
  }
  let setNow;
  const day = (claimed = false) => ({ completed: true, bestTurn: 60, claimed, claimedAt: claimed ? 1000 : 0 });
  const b = await openMagitech({
    start: false,
    saved: {
      'raid:adventPack:v2': JSON.stringify({ savedAt: Date.parse('2027-01-25T12:00:00Z'), months: manifest.months, packs: old }),
      [magitechKey('raid:cosmetics:v1')]: JSON.stringify({ unlocked: ['trail_ice_cyclone', 'frame_frost'], equipped: { trail: 'trail_ice_cyclone', frame: 'frame_frost' } }),
      [magitechKey('raid:advent:v2')]: JSON.stringify({ events: {
        '2027-01': { days: { '4': day(true), '9': day(), '21': day(), '25': day() } },
        '2027-02': { days: { '8': day() } },
      }, dailyBest: {} }),
    },
    setup(w) { setNow = mutableAdventClock(w, '2027-01-25T12:00:00Z'); w.fetch = () => Promise.reject(new Error('offline')); },
  });
  const doc = b.dom.window.document, r = b.raid;
  try {
    for (const [month, days] of Object.entries(fixes)) {
      const pack = r.getAdventMonths().find(m => m.id === month);
      for (const [dayNum, fix] of Object.entries(days)) {
        const reward = r.getAdventDayConfig(Number(dayNum), pack);
        assert.equal(reward.id, fix.id);
        assert.equal(reward.kind, 'ribbon');
        assert.deepEqual(Array.from(reward.unlocks), [fix.id]);
      }
    }
    let state = r.readCosmeticsState();
    assert.ok(state.unlocked.includes('trail_ice_cyclone'), 'an already earned trail is not taken away');
    assert.ok(state.unlocked.includes('ribbon_ice_cyclone'), 'the corrected arc is granted for the already claimed day');
    assert.equal(state.equipped.trail, 'trail_ice_cyclone');
    assert.ok(!state.unlocked.includes('ribbon_steam_plume'), 'an unclaimed day is not granted for free');
    r.openAdventModal('contract', 9);
    assert.match(doc.querySelector('.ahc-reward-preview strong').textContent, /Паровой шлейф/, 'cached text is corrected too');
    doc.querySelector('#advent-claim-btn').click();
    assert.match(doc.querySelector('#advent-reward-banner').textContent, /Паровой шлейф/);
    assert.doesNotMatch(doc.querySelector('#advent-reward-banner').textContent, /OLD FINGER TRAIL/);
    assert.equal(r.claimAdventDay(21, '2027-01').ok, true);
    assert.equal(r.claimAdventDay(25, '2027-01').ok, true);
    state = r.readCosmeticsState();
    assert.ok(state.unlocked.includes('frame_polaris'));
    assert.equal(state.equipped.frames.arena.id, 'frame_frost', 'legendary finale does not replace equipment');
    assert.equal(Object.keys(state.souvenirs).length, 0, 'a finale is not an automatic keepsake');
    assert.ok(state.unlocked.includes('ribbon_steam_plume') && state.unlocked.includes('ribbon_crystal_shards'));
    assert.ok(!state.unlocked.includes('trail_steam_plume') && !state.unlocked.includes('trail_crystal_shards'));
    setNow('2027-02-10T12:00:00Z');
    assert.equal(r.claimAdventDay(8, '2027-02').ok, true);
    state = r.readCosmeticsState();
    assert.ok(state.unlocked.includes('ribbon_facet_light'));
    assert.ok(!state.unlocked.includes('trail_facet_light'));
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('seasonal Advent rules: cloud merge preserves and converges competing offline souvenirs', async () => {
  const at = iso => Date.parse(iso);
  const local = {
    unlocked: ['ribbon_frost', 'frame_ice_facet'], equipped: {},
    souvenirs: { '2027-winter': { id: 'frame_ice_facet', chosenAt: at('2027-03-02T10:00:00Z') } },
  };
  const b = await openMagitech({
    start: false, saved: { [magitechKey('raid:cosmetics:v1')]: JSON.stringify(local) },
    setup(w) { wardrobeClock(w, '2027-03-05T12:00:00Z'); },
  });
  try {
    const r = b.raid;
    const remote = {
      unlocked: ['ribbon_frost', 'frame_ice_facet'], equipped: {},
      souvenirs: { '2027-winter': { id: 'ribbon_frost', chosenAt: at('2027-02-27T10:00:00Z') } },
    };
    assert.equal(r.mergeCloudCosmeticsAndAdvent(remote, null), true);
    assert.equal(r.readCosmeticsState().souvenirs['2027-winter'].id, 'ribbon_frost', 'earlier offline selection wins');
    assert.equal(r.mergeCloudCosmeticsAndAdvent(local, null), false, 'later stale device cannot overwrite it');
    r.mergeCloudCosmeticsAndAdvent({ unlocked: ['ribbon_frost'], equipped: {} }, null);
    assert.equal(r.readCosmeticsState().souvenirs['2027-winter'].id, 'ribbon_frost', 'old clients cannot erase the choice');
    r.mergeCloudCosmeticsAndAdvent({ unlocked: [], souvenirs: {
      '2028-winter': { id: 'frame_ice_facet', chosenAt: at('2028-02-27T10:00:00Z') },
    } }, null);
    assert.equal(r.readCosmeticsState().souvenirs['2028-winter'].id, 'frame_ice_facet', 'partial updates can choose an item already owned locally');
    assert.equal(r.isAdventCosmeticAvailable('ribbon_frost', r.readCosmeticsState().souvenirs), true);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('seasonal Advent rules: real catch-up battle returns to its month and an expired battle cannot grant progress', async () => {
  const { manifest, packs } = wardrobeRewardFixtures();
  const march = {
    id: '2027-03', from: '2027-03-01', to: '2027-03-31', season: 'spring', label: 'Весна',
    rewards: Array.from({ length: 25 }, (_, i) => ({ day: i + 1, kind: 'trophy', id: 'capsule', icon: '🎁' })),
    strings: { ru: { label: 'Весна', modalTitle: 'Март', days: {} } },
  };
  manifest.months.push({ id: march.id, from: march.from, to: march.to, pack: '2027-03.json' });
  packs[march.id] = march;
  let setNow;
  const b = await openMagitech({
    start: false,
    saved: { 'raid:adventPack:v2': JSON.stringify({ savedAt: Date.parse('2027-03-02T12:00:00Z'), months: manifest.months, packs }) },
    setup(w) { setNow = mutableAdventClock(w, '2027-03-02T12:00:00Z'); w.fetch = () => Promise.reject(new Error('offline')); },
  });
  const doc = b.dom.window.document, r = b.raid;
  try {
    r.openAdventModal('contract');
    doc.querySelector('[data-catchup]').click();
    assert.equal(r.getAdventMonth().id, '2027-02');
    doc.querySelector('#advent-play-btn').click();
    assert.equal(r.state.dailyContract.date, '2027-02-01');
    r.state.turn = 49;
    endBuiltRaid(r);
    await until(() => r.state.pendingModal === 'gameover' && doc.querySelector('#modal.show .gdc-open-btn'));
    assert.equal(r.readAdventState().events['2027-02'].days['1'].completed, true);
    doc.querySelector('.gdc-open-btn').click();
    assert.equal(r.getAdventMonth().id, '2027-02', 'game-over returns to the catch-up month, not March');
    assert.ok(doc.querySelector('#advent-claim-btn'));
    doc.querySelector('#advent-claim-btn').click();
    assert.equal(r.readAdventState().events['2027-02'].days['1'].claimed, true);

    setNow('2027-03-04T23:59:00Z');
    doc.querySelector('.advent-cell[data-day="2"]').click();
    doc.querySelector('#advent-play-btn').click();
    assert.equal(r.state.dailyContract.date, '2027-02-02');
    setNow('2027-03-05T00:00:01Z');
    r.state.turn = 49;
    endBuiltRaid(r);
    await until(() => r.state.pendingModal === 'gameover' && doc.querySelector('#modal.show .gdc-text'));
    assert.match(doc.querySelector('.gdc-text').textContent, /окошко сейчас недоступно/i);
    assert.equal(r.readAdventState().events['2027-02'].days['2'], undefined, 'finishing after the deadline cannot reopen a window');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('seasonal Advent rules: an open calendar loads the new month at UTC midnight without fetching future packs', async () => {
  const { manifest, packs } = wardrobeRewardFixtures();
  let setNow;
  const requests = [];
  const b = await openMagitech({
    start: false,
    saved: {
      // Deliberately fresh but stale metadata: Jan is published after startup.
      'raid:adventPack:v2': JSON.stringify({ savedAt: Date.parse('2026-12-31T23:59:00Z'), months: [], packs: {} }),
    },
    setup(w) {
      setNow = mutableAdventClock(w, '2026-12-31T23:59:00Z');
      w.fetch = async url => {
        const path = String(url);
        requests.push(path);
        if (path.endsWith('/manifest-v3.json')) return { ok: true, json: async () => manifest };
        if (path.endsWith('/2027-01.json')) return { ok: true, json: async () => packs['2027-01'] };
        throw new Error(`unexpected request ${path}`);
      };
    },
  });
  const doc = b.dom.window.document, r = b.raid;
  try {
    r.openAdventModal('contract');
    assert.equal(r.getAdventMonth().id, '2026-12');
    setNow('2027-01-01T00:00:01Z');
    await until(() => r.getAdventMonth().id === '2027-01' && doc.querySelectorAll('.advent-cell').length === 25);
    assert.equal(doc.querySelectorAll('.advent-cell.is-future').length, 24);
    assert.match(doc.querySelector('#advent-modal-title').textContent, /Январский/);
    assert.ok(requests.some(url => url.endsWith('/manifest-v3.json')));
    assert.ok(requests.some(url => url.endsWith('/2027-01.json')));
    assert.equal(requests.some(url => url.endsWith('/2027-02.json')), false);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('seasonal Advent rules: a live manifest keeps working beyond two years of monthly packs', async () => {
  const months = Array.from({ length: 30 }, (_, i) => {
    const year = 2027 + Math.floor(i / 12), month = i % 12 + 1;
    const id = `${year}-${String(month).padStart(2, '0')}`;
    const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return { id, from: `${id}-01`, to: `${id}-${last}`, label: id, pack: `${id}.json` };
  });
  const current = months.at(-1);
  const pack = { ...current, season: 'summer', rewards: Array.from({ length: 25 }, (_, i) => ({
    day: i + 1, kind: 'trophy', id: 'capsule', icon: '🎁',
  })) };
  const b = await openMagitech({
    start: false,
    setup(w) {
      wardrobeClock(w, '2029-06-01T12:00:00Z');
      w.fetch = async url => String(url).endsWith('/manifest-v3.json')
        ? { ok: true, json: async () => ({ months }) }
        : String(url).endsWith(`/${current.pack}`) ? { ok: true, json: async () => pack } : { ok: false };
    },
  });
  try {
    await until(() => b.raid.getAdventMonth().id === current.id && b.raid.getAdventDays().length === 25);
    assert.equal(b.raid.getAdventMonths().length, 31, 'built-in December and all 30 manifest months remain available');
    b.raid.openAdventModal('contract');
    assert.equal(b.dom.window.document.querySelectorAll('.advent-cell').length, 25);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

for (const [lang, today] of [['ru', '2028-06-26'], ['en', '2027-02-26']]) test(`seasonal Advent rules: a Daily Contract without an Advent window is honest in ${lang}`, async () => {
  const { manifest, packs } = wardrobeRewardFixtures();
  const iso = `${today}T12:00:00Z`;
  const b = await openMagitech({
    start: false,
    saved: { 'raid:adventPack:v2': JSON.stringify({ savedAt: Date.parse(iso), months: manifest.months, packs }) },
    setup(w) { wardrobeClock(w, iso); w.fetch = () => Promise.reject(new Error('offline')); },
  });
  const doc = b.dom.window.document, r = b.raid;
  try {
    r.setLanguage(lang);
    r.openAdventModal('contract');
    assert.equal(r.getAdventMonth().id, today === '2028-06-26' ? '2028-06' : '2027-02');
    if (today === '2028-06-26') {
      assert.equal(doc.querySelectorAll('.advent-cell').length, 25);
      assert.equal(doc.querySelectorAll('.advent-cell.is-closed').length, 0, 'earlier June windows remain playable in the tail');
    }
    assert.match(doc.querySelector('.advent-today').textContent, lang === 'ru' ? /без окна Адвента/i : /no Advent window/i);

    // Fail below the old gift threshold, reach that threshold without winning,
    // and finally win. None of the three runs has an Advent gift to offer.
    for (const previousTurn of [19, 49, 99]) {
      doc.querySelector('#advent-today-play-btn').click();
      assert.equal(r.state.dailyContract.date, today);
      assert.equal(r.state.dailyContract.dayNum, null);
      assert.equal(r.state.dailyContract.isToday, true);
      const flash = doc.querySelector('#flash').textContent;
      assert.match(flash, /100/);
      assert.doesNotMatch(flash, /подар|gift/i, 'the start message promises no nonexistent gift');
      r.state.turn = previousTurn;
      if (previousTurn === 99) {
        r.state.board = Array.from({ length: 36 }, () => ({ type: 'sword' }));
        r.endEnemyTurn();
        assert.equal(r.state.won, true);
      } else endBuiltRaid(r);
      await until(() => r.state.pendingModal === 'gameover' && doc.querySelector('#modal.show .gdc-text'));
      const text = doc.querySelector('.gdc-text').textContent;
      if (previousTurn === 99) {
        assert.match(text, lang === 'ru' ? /победа в спринте.*без окошка/i : /sprint victory.*no Advent window/i);
        assert.ok(doc.querySelector('.gameover-daily-card').classList.contains('is-gold'));
      } else {
        assert.match(text, lang === 'ru' ? /забег завершён.*без окошка/i : /run finished.*no Advent window/i);
        assert.ok(!doc.querySelector('.gameover-daily-card').classList.contains('is-done'), 'no gift is marked completed');
      }
      if (previousTurn !== 99) doc.querySelector('.gdc-open-btn').click();
    }
    assert.ok(r.readAdventState().dailyBest[today]);
    assert.equal(r.readAdventState().events['2027-02'], undefined, 'today’s contract does not unlock an Advent window');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('seasonal Advent rules: all 25 completed catch-up windows can be claimed in sequence on the same day', async () => {
  const { manifest, packs } = wardrobeRewardFixtures();
  const days = Object.fromEntries(Array.from({ length: 25 }, (_, i) => [String(i + 1), {
    bestTurn: 60, completed: true, claimed: false,
  }]));
  const b = await openMagitech({
    start: false,
    saved: {
      'raid:adventPack:v2': JSON.stringify({ savedAt: Date.parse('2027-02-26T12:00:00Z'), months: manifest.months, packs }),
      [magitechKey('raid:advent:v2')]: JSON.stringify({ events: { '2027-02': { days } }, dailyBest: {} }),
    },
    setup(w) { wardrobeClock(w, '2027-02-26T12:00:00Z'); w.fetch = () => Promise.reject(new Error('offline')); },
  });
  try {
    const r = b.raid, feb = r.getAdventMonths().find(month => month.id === '2027-02');
    for (let day = 1; day <= 25; day++) {
      assert.equal(r.getAdventDayAccess(day, feb).allowed, true, `window ${day} is next`);
      if (day < 25) assert.equal(r.getAdventDayAccess(day + 1, feb).reason, 'sequence');
      assert.equal(r.claimAdventDay(day, feb.id).ok, true, `window ${day} claimed`);
    }
    assert.equal(Object.values(r.readAdventState().events['2027-02'].days).filter(day => day.claimed).length, 25);
    assert.equal(Object.keys(r.readCosmeticsState().souvenirs).length, 0, 'finishing the season still does not choose a souvenir');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('seasonal Advent rules: garage attention includes outgoing claimable gifts after a new month starts', async () => {
  const { manifest, packs } = wardrobeRewardFixtures();
  const march = {
    id: '2027-03', from: '2027-03-01', to: '2027-03-31', season: 'spring', label: 'Весна',
    rewards: Array.from({ length: 25 }, (_, i) => ({ day: i + 1, kind: 'trophy', id: 'capsule', icon: '🎁' })),
    strings: { ru: { label: 'Весна', days: {} }, en: { label: 'Spring', days: {} } },
  };
  manifest.months.push({ id: march.id, from: march.from, to: march.to, season: march.season, label: march.label, pack: '2027-03.json' });
  packs[march.id] = march;
  const day = (claimed = false) => ({ completed: true, bestTurn: 60, claimed, claimedAt: claimed ? 1000 : 0 });
  let setNow;
  const b = await openMagitech({
    start: false,
    saved: {
      'raid:adventPack:v2': JSON.stringify({ savedAt: Date.parse('2027-03-02T12:00:00Z'), months: manifest.months, packs }),
      [magitechKey('raid:cosmetics:v1')]: JSON.stringify({
        unlocked: ['frame_frost'], equipped: {},
        souvenirs: { '2027-winter': { id: 'frame_frost', chosenAt: Date.parse('2027-02-26T12:00:00Z') } },
      }),
      [magitechKey('raid:advent:v2')]: JSON.stringify({ events: {
        '2027-02': { days: { '1': day(true), '2': day(), '3': day(), '10': day() } },
        '2027-03': { days: { '2': day(true), '5': day(true) } },
      }, dailyBest: {} }),
    },
    setup(w) { setNow = mutableAdventClock(w, '2027-03-02T12:00:00Z'); w.fetch = () => Promise.reject(new Error('offline')); },
  });
  const r = b.raid, doc = b.dom.window.document, button = doc.querySelector('#picker-advent');
  const attention = () => button.classList.contains('has-attention');
  try {
    assert.equal(r.getAdventMonth().id, '2027-03');
    const feb = r.getAdventMonths().find(month => month.id === '2027-02');
    assert.equal(r.readAdventState().events['2027-02'].days['2'].completed, true);
    assert.equal(r.getAdventDayAccess(2, feb).allowed, true);
    assert.equal(attention(), true, 'February day 2 is ready even though March is current');
    assert.equal(button.querySelector('.advent-dot').hidden, false);
    assert.equal(r.claimAdventDay(2, '2027-02').ok, true);
    assert.equal(attention(), true, 'the next completed February window is now available');
    assert.equal(r.claimAdventDay(3, '2027-02').ok, true);
    assert.equal(attention(), false, 'a later completed window cannot be claimed out of order');
    assert.equal(button.querySelector('.advent-dot').hidden, true);
    setNow('2027-03-05T00:00:01Z');
    assert.equal(attention(), false, 'the archived catch-up gift does not keep the badge lit');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('seasonal Advent rules: a loaded pack refreshes garage attention without opening the calendar', async () => {
  const { manifest, packs } = wardrobeRewardFixtures();
  let finishPack;
  const b = await openMagitech({
    start: false,
    saved: {
      'raid:adventPack:v2': JSON.stringify({ savedAt: Date.parse('2027-02-10T12:00:00Z'), months: manifest.months, packs: {} }),
      [magitechKey('raid:advent:v2')]: JSON.stringify({ events: {
        '2027-02': { days: { '10': { completed: true, bestTurn: 60, claimed: false } } },
      }, dailyBest: {} }),
    },
    setup(w) {
      wardrobeClock(w, '2027-02-10T12:00:00Z');
      w.fetch = url => String(url).endsWith('/2027-02.json')
        ? new Promise(resolve => { finishPack = () => resolve({ ok: true, json: async () => packs['2027-02'] }); })
        : Promise.reject(new Error('offline'));
    },
  });
  const button = b.dom.window.document.querySelector('#picker-advent');
  try {
    await until(() => typeof finishPack === 'function');
    assert.equal(button.classList.contains('has-attention'), false, 'the gift is not claimable until its pack arrives');
    finishPack();
    await until(() => button.classList.contains('has-attention'));
    assert.equal(button.querySelector('.advent-dot').hidden, false);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

// Spring 2027 exercises the shipped packs, not hand-written substitute months.
function springAdventFixtures() {
  const fs = require('node:fs'), path = require('node:path');
  const dir = path.join(root, 'miniapp_preview', 'content', 'advent');
  const json = file => JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
  const manifest = json('manifest-v2.json');
  return { manifest, packs: Object.fromEntries(manifest.months.map(m => [m.id, json(m.pack)])) };
}

for (const [monthId, ruTitle, enTitle, title, ribbon, badge, frame, enFrame] of [
  ['2027-03', 'Мартовский Адвент — Оттепель', 'March Advent — The Thaw', 'title_first_thaw', 'ribbon_first_stream', 'badge_first_drop', 'frame_first_thaw', 'First Thaw'],
  ['2027-04', 'Апрельский Адвент — Пробуждение', 'April Advent — Awakening', 'title_first_shoot', 'ribbon_green_pulse', 'badge_sprout_signal', 'frame_spring_wake', 'Awakening'],
  ['2027-05', 'Майский Адвент — Цветение', 'May Advent — Bloom', 'title_first_bloom', 'ribbon_petal_breeze', 'badge_first_blossom', 'frame_may_bloom', 'Bloom'],
]) test(`spring Advent 2027: ${monthId} plays the real finale and equips every cosmetic kind`, async () => {
  const { manifest, packs } = springAdventFixtures();
  const now = `${monthId}-25T12:00:00Z`;
  const completed = { completed: true, bestTurn: 50, claimed: false };
  const b = await openMagitech({
    start: false,
    saved: {
      'raid:adventPack:v2': JSON.stringify({ savedAt: Date.parse(now), months: manifest.months, packs }),
      [magitechKey('raid:advent:v2')]: JSON.stringify({ events: { [monthId]: { days: {
        '1': completed, '2': completed, '5': completed,
      } } }, dailyBest: {} }),
    },
    setup(w) { wardrobeClock(w, now); w.fetch = () => Promise.reject(new Error('offline')); },
  });
  const r = b.raid, doc = b.dom.window.document;
  try {
    for (const [day, id, slot] of [[1, title, 'title'], [2, ribbon, 'ribbon'], [5, badge, 'badge']]) {
      const claim = r.claimAdventDay(day, monthId);
      assert.equal(claim.ok, true);
      assert.deepEqual(Array.from(claim.newlyUnlocked), [id]);
      assert.equal(r.equipCosmetic(slot, id), true);
      assert.equal(r.getActiveCosmeticsState().equipped[slot], id);
    }
    assert.equal(r.getEquippedRibbonPalette().length, 4, 'the arc uses a real combat palette');
    r.openAdventModal('contract', 25);
    assert.equal(doc.querySelector('#advent-modal-title').textContent, ruTitle);
    assert.equal(doc.querySelectorAll('.advent-cell').length, 25);
    assert.equal(doc.querySelectorAll('.advent-cell.is-star-day').length, 9);
    assert.match(doc.querySelector('.ahc-star').textContent, /★★★/);
    assert.match(doc.querySelector('.ahc-rule').textContent, /30-го хода/);
    r.setLanguage('en');
    assert.equal(doc.querySelector('#advent-modal-title').textContent, enTitle);
    assert.match(doc.querySelector('.ahc-rule').textContent, /Reach turn 30/);
    doc.querySelector('#advent-play-btn').click();
    assert.equal(r.state.dailyContract.dayNum, 25);
    assert.equal(r.state.dailyContract.starChallenge, 'fast_double_boss');
    assert.equal(r.state.dailyContract.targetTurn, 30);
    r.state.turn = 29;
    endBuiltRaid(r);
    await until(() => r.state.pendingModal === 'gameover' && doc.querySelector('#modal.show .gdc-text'));
    assert.equal(r.readAdventState().events[monthId].days['25'].completed, true);
    const finale = r.claimAdventDay(25, monthId);
    assert.equal(finale.ok, true);
    assert.deepEqual(Array.from(finale.newlyUnlocked), [frame]);
    assert.equal(r.setSurfaceFrame('arena', { id: frame }), true);
    assert.equal(r.setSurfaceFrame('hud', { id: frame }), true);
    assert.equal(doc.documentElement.dataset.cosmeticFrameArena, frame);
    assert.equal(doc.documentElement.dataset.cosmeticFrameHud, frame);
    r.openAdventModal('wardrobe');
    doc.querySelectorAll('.wardrobe-tab')[0].click();
    assert.match(doc.querySelector(`[data-frame-id="${frame}"]`).textContent, new RegExp(enFrame));
    assert.equal(Object.keys(r.readCosmeticsState().souvenirs).length, 0, 'the frame is not an automatic keepsake');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('spring Advent 2027: real March coexists with February catch-up, winter and spring keepsakes and the archive', async () => {
  const { manifest, packs } = springAdventFixtures();
  let setNow;
  const day = { completed: true, bestTurn: 50, claimed: false };
  const initial = '2027-03-01T12:00:00Z';
  const b = await openMagitech({
    start: false,
    saved: {
      'raid:adventPack:v2': JSON.stringify({ savedAt: Date.parse(initial), months: manifest.months, packs }),
      [magitechKey('raid:cosmetics:v1')]: JSON.stringify({ unlocked: ['ribbon_frost', 'frame_polaris'], equipped: { ribbon: 'ribbon_frost' } }),
      [magitechKey('raid:advent:v2')]: JSON.stringify({ events: { '2027-02': { days: { '1': day } } }, dailyBest: {} }),
    },
    setup(w) { setNow = mutableAdventClock(w, initial); w.fetch = () => Promise.reject(new Error('offline')); },
  });
  const r = b.raid, doc = b.dom.window.document;
  try {
    assert.equal(r.getAdventMonth().id, '2027-03');
    const feb = r.getAdventMonths().find(m => m.id === '2027-02');
    assert.equal(r.getAdventDayAccess(1, feb).catchup, true);
    r.openAdventModal('contract');
    assert.equal(doc.querySelector('#advent-modal-title').textContent, 'Мартовский Адвент — Оттепель');
    assert.ok(doc.querySelector('[data-catchup]'));
    doc.querySelector('[data-catchup]').click();
    assert.equal(r.getAdventMonth().id, '2027-02');
    assert.equal(r.claimAdventDay(1, '2027-02').ok, true);
    assert.equal(r.readAdventState().events['2027-02'].days['1'].claimed, true);
    setNow('2027-03-02T12:00:00Z');
    assert.equal(r.chooseAdventSouvenir('ribbon_frost').ok, true);
    assert.equal(r.chooseAdventSouvenir('frame_polaris').reason, 'already_chosen');
    r.openAdventModal('contract', 2);
    assert.equal(r.getAdventMonth().id, '2027-03');
    doc.querySelector('#advent-play-btn').click();
    assert.equal(r.state.dailyContract.date, '2027-03-02');
    assert.equal(r.state.dailyContract.dayNum, 2);
    r.state.turn = 49;
    endBuiltRaid(r);
    await until(() => r.state.pendingModal === 'gameover' && doc.querySelector('#modal.show .gdc-text'));
    assert.equal(r.claimAdventDay(2, '2027-03').ok, true);
    assert.ok(r.readCosmeticsState().unlocked.includes('ribbon_first_stream'));
    assert.equal(r.readAdventState().events['2027-02'].days['1'].claimed, true, 'March never overwrites February');
    assert.equal(r.equipCosmetic('ribbon', 'ribbon_first_stream'), true);
    setNow('2027-03-04T23:59:59Z');
    assert.equal(r.getAdventDayAccess(2, feb).catchup, true);
    assert.equal(r.isAdventCosmeticAvailable('frame_polaris', r.readCosmeticsState().souvenirs), true);
    setNow('2027-03-05T00:00:00Z');
    assert.equal(r.getAdventDayAccess(2, feb).reason, 'closed');
    assert.equal(r.isAdventCosmeticAvailable('frame_polaris', r.readCosmeticsState().souvenirs), false);
    assert.ok(r.readCosmeticsState().unlocked.includes('frame_polaris'), 'archiving never deletes winter rewards');
    assert.equal(r.isAdventCosmeticAvailable('ribbon_frost', r.readCosmeticsState().souvenirs), true, 'winter keepsake stays wearable');
    assert.equal(r.isAdventCosmeticAvailable('ribbon_first_stream', r.readCosmeticsState().souvenirs), true);

    const D = b.dom.window.Date, available = (id, iso) => r.isAdventCosmeticAvailable(id, {}, new D(`${iso}T12:00:00Z`));
    assert.equal(available('frame_spring_wake', '2027-03-31'), false);
    assert.equal(available('frame_spring_wake', '2027-04-01'), true);
    assert.equal(available('frame_may_bloom', '2027-04-30'), false);
    assert.equal(available('frame_may_bloom', '2027-05-01'), true);
    setNow('2027-05-29T00:00:00Z');
    assert.equal(r.getAdventTransition().cycle, '2027-spring');
    assert.equal(r.chooseAdventSouvenir('ribbon_first_stream').ok, true);
    setNow('2027-06-04T23:59:59Z');
    assert.equal(r.isAdventCosmeticAvailable('frame_spring_wake', r.readCosmeticsState().souvenirs), true);
    setNow('2027-06-05T00:00:00Z');
    assert.equal(r.isAdventCosmeticAvailable('frame_spring_wake', r.readCosmeticsState().souvenirs), false);
    assert.equal(r.isAdventCosmeticAvailable('ribbon_first_stream', r.readCosmeticsState().souvenirs), true);
    assert.equal(available('frame_may_bloom', '2028-04-30'), false);
    assert.equal(available('frame_may_bloom', '2028-05-01'), true);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('spring Advent 2027: offline winter cache gains six stars without changing rewards, progress or a live contract', async () => {
  const { manifest, packs } = wardrobeRewardFixtures();
  const modern = springAdventFixtures().packs;
  const old = JSON.parse(JSON.stringify(packs));
  for (const month of Object.values(old)) {
    month.starDays = month.starDays.filter(rule => rule.day >= 23);
    month.strings.ru.days['23'] = month.strings.ru.days['23'].replace('Финальный рывок:', 'Первый вызов:');
    month.strings.en.days['24'] = month.strings.en.days['24'].replace('Double challenge:', 'Second challenge:');
  }
  const now = '2027-01-15T12:00:00Z';
  const savedProgress = { events: {
    '2026-12': { days: { '6': { completed: true, claimed: true, bestTurn: 35, claimedAt: 111 } } },
    '2027-01': { days: { '9': { completed: true, claimed: false, bestTurn: 50 } } },
  }, dailyBest: {} };
  const b = await openMagitech({
    start: false,
    saved: {
      'raid:adventPack:v2': JSON.stringify({ savedAt: Date.parse(now), months: manifest.months, packs: old }),
      [magitechKey('raid:advent:v2')]: JSON.stringify(savedProgress),
      [magitechKey('raid:cosmetics:v1')]: JSON.stringify({ unlocked: ['title_snow_catcher'], equipped: { title: 'title_snow_catcher' } }),
    },
    setup(w) { wardrobeClock(w, now); w.fetch = () => Promise.reject(new Error('offline')); },
  });
  const r = b.raid, doc = b.dom.window.document;
  try {
    for (const monthId of ['2027-01', '2027-02']) {
      const month = r.getAdventMonths().find(m => m.id === monthId);
      const expected = modern[monthId].starDays;
      assert.deepEqual(Array.from(month.starDays, rule => [rule.day, rule.challenge, rule.stars]),
        expected.map(rule => [rule.day, rule.challenge, rule.stars]));
      for (const reward of packs[monthId].rewards) {
        assert.equal(r.getAdventDayConfig(reward.day, month).id, reward.id, `${monthId} day ${reward.day} reward is unchanged`);
      }
      assert.match(month.strings.ru.days['23'], /Финальный рывок/);
      assert.match(month.strings.en.days['24'], /Double challenge/);
    }
    assert.equal(r.readAdventState().events['2026-12'].days['6'].claimed, true);
    assert.equal(r.readAdventState().events['2026-12'].days['6'].claimedAt, 111);
    assert.equal(r.claimAdventDay(9, '2027-01').ok, true, 'old completed day remains claimable');
    assert.ok(r.readCosmeticsState().unlocked.includes('ribbon_steam_plume'));
    assert.ok(r.readCosmeticsState().unlocked.includes('title_snow_catcher'));

    // A daily battle already started under the previous contract keeps its
    // immutable snapshot, while new battles use the expanded star schedule.
    r.newGame(1337);
    assert.equal(r.saveRun(), true);
    const runKey = magitechKey('raid:activeRun');
    const normalBefore = JSON.parse(b.dom.window.localStorage.getItem(runKey));
    const updated = r.getDailyContract('2027-01-15');
    assert.equal(updated.starChallenge, 'double_boss');
    assert.equal(updated.targetTurn, 30);
    const oldContract = { ...updated, star: false, starChallenge: '', targetTurn: 50, goldTurn: 100 };
    r.newGame(oldContract.seed, oldContract);
    // Switching modes saves the existing normal slot once more (and advances
    // its revision), but does not change the saved run itself.
    const normalSave = b.dom.window.localStorage.getItem(runKey);
    assert.deepEqual(JSON.parse(normalSave).state, normalBefore.state);
    assert.equal(Object.isFrozen(r.state.dailyContract), true);
    assert.equal(r.state.dailyContract.targetTurn, 50);
    r.state.turn = 29;
    endBuiltRaid(r);
    await until(() => r.state.pendingModal === 'gameover' && doc.querySelector('#modal.show .gdc-text'));
    assert.equal(r.readAdventState().events['2027-01'].days['15'].completed, false, 'the old battle still needs turn 50');
    assert.equal(b.dom.window.localStorage.getItem(runKey), normalSave, 'normal saved run is untouched');
    r.newGame(oldContract.seed, oldContract);
    r.state.turn = 49;
    endBuiltRaid(r);
    await until(() => r.state.pendingModal === 'gameover' && doc.querySelector('#modal.show .gdc-text'));
    assert.equal(r.readAdventState().events['2027-01'].days['15'].completed, true);
    assert.equal(b.dom.window.localStorage.getItem(runKey), normalSave);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('spring Advent 2027: a stale offline index shows the missing March pack, keeps February catch-up and retries', async () => {
  const { manifest: oldManifest, packs: oldPacks } = wardrobeRewardFixtures();
  const { manifest, packs } = springAdventFixtures();
  const now = '2027-03-02T12:00:00Z';
  const calls = [];
  let online = false;
  const b = await openMagitech({
    start: false,
    saved: {
      // This index was saved recently, before spring was published.
      'raid:adventPack:v2': JSON.stringify({ savedAt: Date.parse(now), months: oldManifest.months, packs: oldPacks }),
    },
    setup(w) {
      wardrobeClock(w, now);
      w.fetch = async url => {
        const path = String(url); calls.push(path);
        if (!online) throw new Error('offline');
        if (path.endsWith('/manifest-v3.json')) return { ok: true, json: async () => manifest };
        if (path.endsWith('/2027-03.json')) return { ok: true, json: async () => packs['2027-03'] };
        throw new Error('not requested');
      };
    },
  });
  const r = b.raid, doc = b.dom.window.document;
  try {
    assert.equal(r.getAdventMonth().id, '2027-03');
    assert.equal(r.getAdventDays().length, 0, 'metadata is not a downloaded reward pack');
    r.setLanguage('en');
    r.openAdventModal('contract');
    assert.match(doc.querySelector('#advent-modal-title').textContent, /Advent.*March 2027/);
    assert.match(doc.querySelector('.ahc-future-lock').textContent, /not been downloaded/i);
    assert.equal(doc.querySelector('.advent-today'), null, 'March 2 is not mislabelled as a no-window day');
    assert.ok(doc.querySelector('[data-catchup]'), 'the loaded February calendar remains reachable');
    doc.querySelector('[data-catchup]').click();
    assert.equal(r.getAdventMonth().id, '2027-02');
    assert.equal(doc.querySelectorAll('.advent-cell').length, 25);
    await until(() => calls.some(url => url.endsWith('/manifest-v3.json'))
      && calls.some(url => url.endsWith('/2027-03.json')));
    await new Promise(resolve => setImmediate(resolve)); // let the offline request settle
    online = true;
    r.closeAdventModal();
    r.openAdventModal('contract');
    await until(() => r.getAdventDays().length === 25 && doc.querySelectorAll('.advent-cell').length === 25);
    assert.equal(doc.querySelector('#advent-modal-title').textContent, 'March Advent — The Thaw');
    assert.ok(calls.some(url => url.endsWith('/2027-03.json')));
    assert.equal(calls.some(url => url.endsWith('/2027-04.json') || url.endsWith('/2027-05.json')), false);
    const cached = JSON.parse(b.dom.window.localStorage.getItem('raid:adventPack:v4'));
    assert.equal(cached.savedAt, Date.parse(now), 'a month fetch did not refresh the old index timestamp');
    assert.equal(cached.revision, 0, 'a failed index fetch is never marked as a fresh revision');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('spring Advent 2027: a fresh-looking old index refreshes on startup without prefetching future packs', async () => {
  const { manifest: oldManifest, packs: oldPacks } = wardrobeRewardFixtures();
  const { manifest, packs } = springAdventFixtures();
  const now = '2027-03-02T12:00:00Z', calls = [];
  const b = await openMagitech({
    start: false,
    saved: { 'raid:adventPack:v2': JSON.stringify({ savedAt: Date.parse(now), months: oldManifest.months, packs: oldPacks }) },
    setup(w) {
      wardrobeClock(w, now);
      w.fetch = async url => {
        const path = String(url); calls.push(path);
        if (path.endsWith('/manifest-v3.json')) return { ok: true, json: async () => manifest };
        if (path.endsWith('/2027-03.json')) return { ok: true, json: async () => packs['2027-03'] };
        throw new Error('unexpected pack');
      };
    },
  });
  try {
    await until(() => b.raid.getAdventMonth().id === '2027-03' && b.raid.getAdventDays().length === 25);
    assert.equal(calls.filter(url => url.endsWith('/manifest-v3.json')).length, 1);
    assert.equal(calls.filter(url => url.endsWith('/2027-03.json')).length, 1);
    assert.equal(calls.some(url => url.endsWith('/2027-04.json') || url.endsWith('/2027-05.json')), false);
    const cached = JSON.parse(b.dom.window.localStorage.getItem('raid:adventPack:v4'));
    assert.equal(cached.revision, 3);
    assert.equal(cached.savedAt, Date.parse(now));
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('spring Advent compatibility: new packs use an isolated cache while the old winter cache remains readable', async () => {
  const { manifest: legacy, packs: winterPacks } = wardrobeRewardFixtures();
  const { manifest, packs } = springAdventFixtures();
  const now = '2027-03-02T12:00:00Z', calls = [];
  const oldCache = JSON.stringify({ savedAt: Date.parse(now), months: legacy.months, packs: winterPacks });
  const b = await openMagitech({
    start: false,
    saved: { 'raid:adventPack:v2': oldCache },
    setup(w) {
      wardrobeClock(w, now);
      w.fetch = async url => {
        const path = String(url); calls.push(path);
        if (path.endsWith('/manifest-v3.json')) return { ok: true, json: async () => manifest };
        if (path.endsWith('/2027-03.json')) return { ok: true, json: async () => packs['2027-03'] };
        throw new Error('unexpected pack');
      };
    },
  });
  try {
    await until(() => b.raid.getAdventDays().length === 25
      && b.raid.getAdventMonth().id === '2027-03'
      && !!b.dom.window.localStorage.getItem('raid:adventPack:v4'));
    assert.equal(b.dom.window.localStorage.getItem('raid:adventPack:v2'), oldCache, 'the old client sees exactly its original cache');
    const old = JSON.parse(oldCache);
    assert.deepEqual(old.months.map(m => m.id), ['2027-01', '2027-02']);
    assert.equal(old.packs['2027-03'], undefined);
    const upgraded = JSON.parse(b.dom.window.localStorage.getItem('raid:adventPack:v4'));
    assert.equal(upgraded.packs['2027-02'].rewards.length, 25, 'old winter packs migrate');
    assert.equal(upgraded.packs['2027-03'].rewards.length, 25, 'spring is written only to the isolated cache');
    assert.ok(calls.some(path => path.endsWith('/manifest-v3.json')));
    assert.equal(calls.some(path => path.endsWith('/manifest.json')), false);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }

  // A damaged new cache must not hide an intact old one, even without a network.
  const offline = await openMagitech({
    start: false,
    saved: { 'raid:adventPack:v2': oldCache, 'raid:adventPack:v4': '{broken' },
    setup(w) { wardrobeClock(w, '2027-02-10T12:00:00Z'); w.fetch = () => Promise.reject(new Error('offline')); },
  });
  try {
    assert.equal(offline.raid.getAdventMonth().id, '2027-02');
    assert.equal(offline.raid.getAdventDays().length, 25);
    assert.equal(offline.raid.getAdventStarInfo(9, offline.raid.getAdventMonth()).challenge, 'double_boss');
    assert.equal(offline.dom.window.localStorage.getItem('raid:adventPack:v2'), oldCache);
    assert.deepEqual(offline.errors, []);
  } finally { offline.dom.window.close(); }
});

test('spring Advent compatibility: an unsupported future cosmetic cannot consume a completed gift', async () => {
  const { manifest, packs } = springAdventFixtures();
  const now = '2027-03-01T12:00:00Z';
  const future = JSON.parse(JSON.stringify(packs['2027-03']));
  future.rewards[0].id = 'title_not_in_this_build';
  const b = await openMagitech({
    start: false,
    saved: {
      'raid:adventPack:v3': JSON.stringify({ savedAt: Date.parse(now), revision: 2, months: manifest.months, packs: { '2027-03': future } }),
      [magitechKey('raid:advent:v2')]: JSON.stringify({ events: { '2027-03': { days: {
        '1': { completed: true, bestTurn: 50, claimed: false },
      } } }, dailyBest: {} }),
    },
    setup(w) { wardrobeClock(w, now); w.fetch = () => Promise.reject(new Error('offline')); },
  });
  const r = b.raid, doc = b.dom.window.document;
  try {
    const before = JSON.stringify([r.readAdventState(), r.readCosmeticsState()]);
    assert.equal(r.claimAdventDay(1, '2027-03').reason, 'unsupported_reward');
    assert.equal(JSON.stringify([r.readAdventState(), r.readCosmeticsState()]), before);
    r.openAdventModal('contract', 1);
    assert.match(doc.querySelector('.ahc-future-lock').textContent, /после обновления игры.*прогресс сохранён/i);
    assert.equal(doc.querySelector('#advent-claim-btn'), null);
    assert.ok(doc.querySelector('#advent-play-btn'), 'replaying remains possible');
    r.setLanguage('en');
    assert.match(doc.querySelector('.ahc-future-lock').textContent, /update the game.*progress is safe/i);
    assert.equal(JSON.stringify([r.readAdventState(), r.readCosmeticsState()]), before);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('spring Advent compatibility: lost claimed items recover offline and after a cloud merge, without extra rewards', async () => {
  const now = '2027-06-05T12:00:00Z';
  const savedAdvent = { events: { '2027-03': { days: {
    '1': { completed: true, claimed: true, bestTurn: 50, claimedAt: 111 },
    '2': { completed: true, claimed: false, bestTurn: 50 },
    '3': { completed: true, claimed: true, bestTurn: 50, claimedAt: 333 }, // story
    '4': { completed: true, claimed: true, bestTurn: 50, claimedAt: 444, trophyClaimed: true },
    '25': { completed: true, claimed: true, bestTurn: 30, claimedAt: 555 },
  } } }, dailyBest: {} };
  const b = await openMagitech({
    start: false, url: 'https://raid.test/?adventBase=off',
    saved: {
      [magitechKey('raid:advent:v2')]: JSON.stringify(savedAdvent),
      [magitechKey('raid:cosmetics:v1')]: JSON.stringify({ unlocked: ['title_snow_catcher'], equipped: { title: 'title_snow_catcher' } }),
    },
    setup(w) { wardrobeClock(w, now); w.fetch = () => Promise.reject(new Error('offline')); },
  });
  const r = b.raid;
  try {
    let cos = r.readCosmeticsState(), adv = r.readAdventState();
    assert.ok(cos.unlocked.includes('title_snow_catcher'));
    assert.ok(cos.unlocked.includes('title_first_thaw'));
    assert.ok(cos.unlocked.includes('frame_first_thaw'));
    assert.equal(cos.unlocked.includes('ribbon_first_stream'), false, 'a merely completed window grants nothing');
    assert.equal(cos.equipped.title, 'title_snow_catcher', 'repair never equips anything');
    assert.equal(Object.keys(cos.souvenirs).length, 0, 'repair never chooses a keepsake');
    assert.equal(adv.events['2027-03'].days['1'].claimedAt, 111);
    assert.equal(adv.events['2027-03'].days['4'].trophyClaimed, true, 'no capsule is replayed');
    assert.equal(adv.events['2027-03'].days['25'].claimedAt, 555);
    const beforeMarch = JSON.stringify(adv.events['2027-03']);

    // The same repair applies to a profile arriving from a second device after
    // startup, while leaving already-earned and merely completed items alone.
    assert.equal(r.mergeCloudCosmeticsAndAdvent(null, { events: {
      '2027-04': { days: { '6': { completed: true, claimed: true, bestTurn: 30, claimedAt: 666 } } },
      '2027-05': { days: { '25': { completed: true, claimed: true, bestTurn: 30, claimedAt: 777 } } },
    }, dailyBest: {} }), true);
    cos = r.readCosmeticsState(); adv = r.readAdventState();
    assert.ok(cos.unlocked.includes('ribbon_living_coil'));
    assert.ok(cos.unlocked.includes('frame_may_bloom'));
    assert.equal(cos.unlocked.includes('ribbon_first_stream'), false);
    assert.equal(JSON.stringify(adv.events['2027-03']), beforeMarch);
    assert.equal(cos.equipped.title, 'title_snow_catcher');
    assert.equal(Object.keys(cos.souvenirs).length, 0);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('spring Advent compatibility: a chosen keepsake survives an old offline client rewriting cosmetics', async () => {
  const before = '2027-05-30T12:00:00Z', after = '2027-06-05T12:00:00Z';
  const b = await openMagitech({
    start: false, url: 'https://raid.test/?adventBase=off',
    saved: {
      [magitechKey('raid:advent:v2')]: JSON.stringify({ events: { '2027-03': { days: {
        '1': { completed: true, claimed: true, bestTurn: 50, claimedAt: Date.parse('2027-03-01T12:00:00Z') },
      } } }, dailyBest: {} }),
      [magitechKey('raid:cosmetics:v1')]: JSON.stringify({ unlocked: ['badge_snowflake'], equipped: { badge: 'badge_snowflake' } }),
    },
    setup(w) { wardrobeClock(w, before); w.fetch = () => Promise.reject(new Error('offline')); },
  });
  let saved, chosenAt;
  try {
    const r = b.raid;
    assert.ok(r.readCosmeticsState().unlocked.includes('title_first_thaw'));
    assert.equal(r.chooseAdventSouvenir('title_first_thaw').ok, true);
    chosenAt = r.readCosmeticsState().souvenirs['2027-spring'].chosenAt;
    saved = raidStorage(b.dom.window);
    assert.equal(JSON.parse(saved[magitechKey('raid:adventSouvenirsBackup:v3')])['2027-spring'].chosenAt, chosenAt);
    // The old #135 sanitizer keeps its known winter badge but drops both the
    // spring item and its choice when it writes the shared cosmetics blob.
    const old = JSON.parse(saved[magitechKey('raid:cosmetics:v1')]);
    old.unlocked = old.unlocked.filter(id => id !== 'title_first_thaw');
    delete old.souvenirs['2027-spring'];
    saved[magitechKey('raid:cosmetics:v1')] = JSON.stringify(old);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }

  const restored = await openMagitech({
    start: false, url: 'https://raid.test/?adventBase=off', saved,
    setup(w) { wardrobeClock(w, after); w.fetch = () => Promise.reject(new Error('offline')); },
  });
  try {
    const r = restored.raid, cos = r.readCosmeticsState();
    assert.ok(cos.unlocked.includes('title_first_thaw'));
    assert.ok(cos.unlocked.includes('badge_snowflake'));
    assert.equal(cos.souvenirs['2027-spring'].id, 'title_first_thaw');
    assert.equal(cos.souvenirs['2027-spring'].chosenAt, chosenAt, 'the original manual choice is preserved exactly');
    assert.equal(r.isAdventCosmeticAvailable('title_first_thaw', cos.souvenirs), true, 'the keepsake remains wearable after spring');
    assert.equal(cos.equipped.badge, 'badge_snowflake', 'the repair does not change equipment');
    assert.equal(r.readAdventState().events['2027-03'].days['1'].claimed, true);
    assert.deepEqual(restored.errors, []);
  } finally { restored.dom.window.close(); }
});

test('spring Advent compatibility: a souvenir backup cannot invent ownership or restore an invalid choice', async () => {
  const chosenAt = Date.parse('2027-05-30T12:00:00Z');
  const b = await openMagitech({
    start: false, url: 'https://raid.test/?adventBase=off',
    saved: { [magitechKey('raid:adventSouvenirsBackup:v1')]: JSON.stringify({
      '2027-spring': { id: 'title_first_thaw', chosenAt },
      '2028-spring': { id: 'frame_may_bloom', chosenAt: Date.parse('2028-05-20T12:00:00Z') }, // outside transition
      '2027-winter': { id: 'frame_may_bloom', chosenAt: Date.parse('2027-03-02T12:00:00Z') }, // wrong season
    }) },
    setup(w) { wardrobeClock(w, '2027-06-05T12:00:00Z'); w.fetch = () => Promise.reject(new Error('offline')); },
  });
  try {
    const cos = b.raid.readCosmeticsState();
    assert.deepEqual(Array.from(cos.unlocked), []);
    assert.equal(Object.keys(cos.souvenirs).length, 0, 'a valid backup without ownership is not a chosen item');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('spring Advent compatibility: late Telegram identity repairs only its own offline profile', async () => {
  const id = 1709, chosenAt = Date.parse('2027-05-30T12:00:00Z');
  const guest = JSON.stringify({ unlocked: ['badge_snowflake'], equipped: { badge: 'badge_snowflake' } });
  const saved = {
    [magitechKey('raid:cosmetics:v1')]: guest,
    [magitechAccountKey(id, 'raid:advent:v2')]: JSON.stringify({ events: { '2027-03': { days: {
      '1': { completed: true, claimed: true, bestTurn: 50, claimedAt: Date.parse('2027-03-01T12:00:00Z') },
    } } }, dailyBest: {} }),
    [magitechAccountKey(id, 'raid:adventSouvenirsBackup:v1')]: JSON.stringify({
      '2027-spring': { id: 'title_first_thaw', chosenAt },
    }),
  };
  const b = await openMagitech({
    start: false, url: 'https://raid.test/?telegram=1&api=off&adventBase=off', saved,
    setup(w) { wardrobeClock(w, '2027-06-05T12:00:00Z'); w.fetch = () => Promise.reject(new Error('offline')); },
  });
  try {
    const win = b.dom.window;
    assert.equal(win.localStorage.getItem(magitechAccountKey(id, 'raid:cosmetics:v1')), null, 'no identity means no profile write');
    win.Telegram = { WebApp: localAccountSDK(id) };
    win.document.querySelector('script[src="https://telegram.org/js/telegram-web-app.js"]').onload();
    const cos = b.raid.readCosmeticsState();
    assert.ok(cos.unlocked.includes('title_first_thaw'));
    assert.equal(cos.souvenirs['2027-spring'].chosenAt, chosenAt);
    assert.equal(win.localStorage.getItem(magitechKey('raid:cosmetics:v1')), guest, 'browser guest remains untouched');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('spring Advent compatibility: an explicit profile reset removes the keepsake backup too', async () => {
  const chosenAt = Date.parse('2027-05-30T12:00:00Z');
  const b = await openMagitech({
    start: false, url: 'https://raid.test/?api=off&adventBase=off',
    saved: {
      [magitechKey('raid:advent:v2')]: JSON.stringify({ events: { '2027-03': { days: {
        '1': { completed: true, claimed: true, bestTurn: 50 },
      } } }, dailyBest: {} }),
      [magitechKey('raid:adventSouvenirsBackup:v1')]: JSON.stringify({
        '2027-spring': { id: 'title_first_thaw', chosenAt },
      }),
      [magitechKey('raid:adventSouvenirsBackup:v2')]: JSON.stringify({
        '2027-spring': { id: 'title_first_thaw', chosenAt },
      }),
      [magitechKey('raid:dailyTopRuleHistory:v1')]: JSON.stringify({ '2027-06-05': 'double_boss' }),
    },
    setup(w) { wardrobeClock(w, '2027-06-05T12:00:00Z'); w.fetch = () => Promise.reject(new Error('offline')); },
  });
  try {
    assert.equal(b.raid.readCosmeticsState().souvenirs['2027-spring'].id, 'title_first_thaw');
    assert.equal((await b.raid.confirmResetProfile()).ok, true);
    assert.equal(b.dom.window.localStorage.getItem(magitechKey('raid:adventSouvenirsBackup:v1')), null);
    assert.equal(b.dom.window.localStorage.getItem(magitechKey('raid:adventSouvenirsBackup:v2')), null);
    assert.equal(b.dom.window.localStorage.getItem(magitechKey('raid:adventSouvenirsBackup:v3')), null);
    assert.equal(b.dom.window.localStorage.getItem(magitechKey('raid:adventStampsBackup:v1')), null);
    assert.equal(b.dom.window.localStorage.getItem(magitechKey('raid:dailyTopRuleHistory:v1')), null);
    assert.deepEqual(Array.from(b.raid.readCosmeticsState().unlocked), []);
    assert.equal(Object.keys(b.raid.readCosmeticsState().souvenirs).length, 0);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('spring Advent compatibility: an unowned backup cannot displace a real keepsake choice', async () => {
  const b = await openMagitech({
    start: false, url: 'https://raid.test/?api=off&adventBase=off',
    saved: {
      [magitechKey('raid:advent:v2')]: JSON.stringify({ events: { '2027-03': { days: {
        '1': { completed: true, claimed: true, bestTurn: 50 },
      } } }, dailyBest: {} }),
      [magitechKey('raid:adventSouvenirsBackup:v1')]: JSON.stringify({
        '2027-spring': { id: 'frame_may_bloom', chosenAt: Date.parse('2027-05-29T12:00:00Z') },
      }),
    },
    setup(w) { wardrobeClock(w, '2027-05-30T12:00:00Z'); w.fetch = () => Promise.reject(new Error('offline')); },
  });
  try {
    const r = b.raid;
    assert.equal(Object.keys(r.readCosmeticsState().souvenirs).length, 0);
    assert.equal(r.chooseAdventSouvenir('title_first_thaw').ok, true);
    assert.equal(r.readCosmeticsState().souvenirs['2027-spring'].id, 'title_first_thaw');
    const backup = JSON.parse(b.dom.window.localStorage.getItem(magitechKey('raid:adventSouvenirsBackup:v3')));
    assert.equal(backup['2027-spring'].id, 'title_first_thaw', 'a real owned choice beats a dormant unowned record');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

// June–November use the real published packs and the isolated latest cache.
function summerAutumnFixtures() {
  const fs = require('node:fs'), path = require('node:path');
  const dir = path.join(root, 'miniapp_preview', 'content', 'advent');
  const read = file => JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
  const manifest = read('manifest-v3.json');
  return { manifest, packs: Object.fromEntries(manifest.months.map(m => [m.id, read(m.pack)])) };
}

for (const [monthId, ruTitle, enTitle, title, ribbon, badge, frame, enFrame] of [
  ['2027-06', 'Июньский Адвент — Солнечный путь', 'June Advent — Sunlit Route', 'title_sunrise_runner', 'ribbon_solar_wake', 'badge_sunrise_signal', 'frame_sunlit_route', 'Sunlit Route'],
  ['2027-07', 'Июльский Адвент — Полдень', 'July Advent — Midday', 'title_noon_pilot', 'ribbon_noon_flare', 'badge_midday_sun', 'frame_sunwheel', 'Sunwheel'],
  ['2027-08', 'Августовский Адвент — Грозовой горизонт', 'August Advent — Storm Horizon', 'title_horizon_watcher', 'ribbon_stormline', 'badge_cloudline', 'frame_thunder_horizon', 'Storm Horizon'],
  ['2027-09', 'Сентябрьский Адвент — Янтарный путь', 'September Advent — Amber Path', 'title_first_leaf', 'ribbon_amber_path', 'badge_first_leaf', 'frame_amber_leaves', 'Amber Leaves'],
  ['2027-10', 'Октябрьский Адвент — Огни тумана', 'October Advent — Lanterns in the Mist', 'title_fog_walker', 'ribbon_fog_lane', 'badge_fog_signal', 'frame_lantern_mist', 'Lanterns in the Mist'],
  ['2027-11', 'Ноябрьский Адвент — Первый иней', 'November Advent — First Frost', 'title_frost_runner', 'ribbon_frost_breath', 'badge_first_rime', 'frame_first_frost', 'First Frost'],
]) test(`summer/autumn Advent 2027: ${monthId} plays the real finale and equips each cosmetic kind`, async () => {
  const { manifest, packs } = summerAutumnFixtures();
  const now = `${monthId}-25T12:00:00Z`, completed = { completed: true, bestTurn: 50, claimed: false };
  const b = await openMagitech({
    start: false,
    saved: {
      'raid:adventPack:v4': JSON.stringify({ savedAt: Date.parse(now), revision: 3, months: manifest.months, packs }),
      [magitechKey('raid:advent:v2')]: JSON.stringify({ events: { [monthId]: { days: { '1': completed, '2': completed, '5': completed } } }, dailyBest: {} }),
    },
    setup(w) { wardrobeClock(w, now); w.fetch = () => Promise.reject(new Error('offline')); },
  });
  const r = b.raid, doc = b.dom.window.document;
  try {
    for (const [day, id, slot] of [[1, title, 'title'], [2, ribbon, 'ribbon'], [5, badge, 'badge']]) {
      const claim = r.claimAdventDay(day, monthId);
      assert.equal(claim.ok, true); assert.deepEqual(Array.from(claim.newlyUnlocked), [id]);
      assert.equal(r.equipCosmetic(slot, id), true);
      assert.equal(r.getActiveCosmeticsState().equipped[slot], id);
    }
    assert.equal(r.getEquippedRibbonPalette().length, 4);
    r.openAdventModal('contract', 25);
    assert.equal(doc.querySelector('#advent-modal-title').textContent, ruTitle);
    assert.equal(doc.querySelectorAll('.advent-cell').length, 25);
    assert.equal(doc.querySelectorAll('.advent-cell.is-star-day').length, 9);
    assert.match(doc.querySelector('.ahc-star').textContent, /★★★/);
    assert.match(doc.querySelector('.ahc-rule').textContent, /30-го хода/);
    r.setLanguage('en');
    assert.equal(doc.querySelector('#advent-modal-title').textContent, enTitle);
    assert.match(doc.querySelector('.ahc-rule').textContent, /Reach turn 30/);
    doc.querySelector('#advent-play-btn').click();
    assert.equal(r.state.dailyContract.starChallenge, 'fast_double_boss');
    assert.equal(r.state.dailyContract.targetTurn, 30);
    r.state.turn = 29; endBuiltRaid(r);
    await until(() => r.state.pendingModal === 'gameover' && doc.querySelector('#modal.show .gdc-text'));
    assert.equal(r.readAdventState().events[monthId].days['25'].completed, true);
    assert.deepEqual(Array.from(r.claimAdventDay(25, monthId).newlyUnlocked), [frame]);
    assert.equal(r.setSurfaceFrame('arena', { id: frame }), true);
    assert.equal(r.setSurfaceFrame('hud', { id: frame }), true);
    assert.equal(doc.documentElement.dataset.cosmeticFrameArena, frame);
    assert.equal(doc.documentElement.dataset.cosmeticFrameHud, frame);
    r.openAdventModal('wardrobe'); doc.querySelectorAll('.wardrobe-tab')[0].click();
    assert.match(doc.querySelector(`[data-frame-id="${frame}"]`).textContent, new RegExp(enFrame));
    assert.equal(Object.keys(r.readCosmeticsState().souvenirs).length, 0, 'the finale never picks a keepsake');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

for (const [cycle, outgoing, incoming, initial, last, after, item, frame] of [
  ['2027-spring', '2027-05', '2027-06', '2027-06-01', '2027-06-04', '2027-06-05', 'title_first_bloom', 'frame_may_bloom'],
  ['2027-summer', '2027-08', '2027-09', '2027-09-01', '2027-09-04', '2027-09-05', 'title_horizon_watcher', 'frame_thunder_horizon'],
  ['2027-autumn', '2027-11', '2027-12', '2027-12-01', '2027-12-04', '2027-12-05', 'title_frost_runner', 'frame_first_frost'],
]) test(`summer/autumn Advent transition: ${cycle} keeps catch-up sequential and the manual keepsake`, async () => {
  const { manifest, packs } = summerAutumnFixtures();
  const done = { completed: true, bestTurn: 50, claimed: false };
  const claimed = { completed: true, bestTurn: 50, claimed: true, claimedAt: Date.parse(`${outgoing}-01T12:00:00Z`) };
  let setNow;
  const b = await openMagitech({
    start: false,
    saved: {
      'raid:adventPack:v4': JSON.stringify({ savedAt: Date.parse(initial), revision: 3, months: manifest.months, packs }),
      [magitechKey('raid:cosmetics:v1')]: JSON.stringify({ unlocked: [item, frame, 'trail_sparkler'], equipped: { title: item, trail: 'trail_sparkler', frames: { arena: { id: frame, on: true } } } }),
      // Ёлка кончилась 1 февраля 2027: след носится дальше только как её сувенир.
      [magitechKey('raid:seasonal')]: JSON.stringify({ treeRetire: { retiredAt: Date.UTC(2027, 1, 1), souvenirKind: 'trail', souvenirId: 'trail_sparkler', archivedTrails: [] } }),
      [magitechKey('raid:advent:v2')]: JSON.stringify({ events: {
        [outgoing]: { days: { '1': claimed, '2': done, '3': done, '25': done } },
        ...(incoming ? { [incoming]: { days: { '1': done } } } : {}),
      }, dailyBest: {} }),
    },
    setup(w) { setNow = mutableAdventClock(w, `${initial}T12:00:00Z`); w.fetch = () => Promise.reject(new Error('offline')); },
  });
  const r = b.raid, doc = b.dom.window.document;
  try {
    const old = r.getAdventMonths().find(m => m.id === outgoing);
    assert.equal(r.getAdventTransition().cycle, cycle);
    assert.equal(r.getAdventDayAccess(2, old).allowed, true);
    assert.equal(r.getAdventDayAccess(3, old).reason, 'sequence');
    assert.equal(r.getAdventDayAccess(25, old).next, 2);
    r.openAdventModal('contract');
    assert.equal(r.getAdventMonth().id, incoming);
    assert.ok(doc.querySelector('[data-catchup]'), 'the outgoing month is reachable beside the incoming calendar');
    assert.equal(r.claimAdventDay(1, incoming).ok, true, 'today’s new calendar remains playable, including offline December');
    doc.querySelector('[data-catchup]').click();
    assert.equal(r.getAdventMonth().id, outgoing);
    assert.equal(r.claimAdventDay(3, outgoing).reason, 'sequence');
    assert.equal(r.claimAdventDay(2, outgoing).ok, true);
    assert.equal(r.claimAdventDay(3, outgoing).ok, true);
    assert.equal(r.readAdventState().events[outgoing].days['25'].claimed, false);
    assert.equal(r.chooseAdventSouvenir('trail_sparkler').reason, 'not_eligible', 'the tree reward remains independent');
    assert.equal(r.chooseAdventSouvenir(item).ok, true);
    assert.equal(r.chooseAdventSouvenir(frame).reason, 'already_chosen');
    setNow(`${last}T23:59:59Z`);
    assert.equal(r.getAdventDayAccess(4, old).allowed, true);
    assert.equal(r.isAdventCosmeticAvailable(frame, r.readCosmeticsState().souvenirs), true);
    setNow(`${after}T00:00:00Z`);
    assert.equal(r.getAdventDayAccess(4, old).reason, 'closed');
    assert.equal(r.isAdventCosmeticAvailable(frame, r.readCosmeticsState().souvenirs), false);
    assert.equal(r.isAdventCosmeticAvailable(item, r.readCosmeticsState().souvenirs), true);
    assert.equal(r.getActiveCosmeticsState().equipped.trail, 'trail_sparkler');
    assert.ok(r.readCosmeticsState().unlocked.includes(frame), 'archiving never deletes a reward');
    assert.equal(r.readCosmeticsState().souvenirs[cycle].id, item);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('summer/autumn Advent compatibility: #136 cache is read-only, refreshed into v4, and future packs stay lazy', async () => {
  const spring = springAdventFixtures(), latest = summerAutumnFixtures();
  const now = '2027-06-02T12:00:00Z', calls = [];
  const oldCache = JSON.stringify({ savedAt: Date.parse(now), revision: 2, months: spring.manifest.months, packs: spring.packs });
  const b = await openMagitech({
    start: false,
    saved: { 'raid:adventPack:v3': oldCache },
    setup(w) {
      wardrobeClock(w, now);
      w.fetch = async url => {
        const name = String(url).split('/').pop(); calls.push(name);
        if (name === 'manifest-v3.json') return { ok: true, json: async () => latest.manifest };
        if (name === '2027-06.json') return { ok: true, json: async () => latest.packs['2027-06'] };
        throw new Error('unexpected pack');
      };
    },
  });
  try {
    await until(() => b.raid.getAdventMonth().id === '2027-06' && b.raid.getAdventDays().length === 25
      && !!b.dom.window.localStorage.getItem('raid:adventPack:v4'));
    const v4 = JSON.parse(b.dom.window.localStorage.getItem('raid:adventPack:v4'));
    assert.equal(v4.revision, 3);
    assert.equal(v4.packs['2027-05'].rewards.length, 25, 'spring remains playable offline');
    assert.equal(v4.packs['2027-06'].rewards.length, 25);
    assert.equal(b.dom.window.localStorage.getItem('raid:adventPack:v3'), oldCache, '#136 never receives new IDs');
    assert.equal(calls.filter(name => name === 'manifest-v3.json').length, 1);
    assert.equal(calls.filter(name => name === '2027-06.json').length, 1);
    assert.ok(!calls.some(name => /^2027-(0[7-9]|1[01])\.json$/.test(name)));
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('summer/autumn Advent compatibility: a downgraded spring client cannot erase summer keepsakes', async () => {
  const { manifest, packs } = summerAutumnFixtures();
  const before = '2027-09-02T12:00:00Z', after = '2027-09-05T12:00:00Z';
  const springAt = Date.parse('2027-05-30T12:00:00Z');
  const progress = { events: {
    '2027-03': { days: { '1': { completed: true, claimed: true, bestTurn: 50, claimedAt: Date.parse('2027-03-01T12:00:00Z') } } },
    '2027-08': { days: { '1': { completed: true, claimed: true, bestTurn: 50, claimedAt: Date.parse('2027-08-01T12:00:00Z') },
      '25': { completed: true, claimed: true, bestTurn: 30, claimedAt: Date.parse('2027-08-25T12:00:00Z') } } },
  }, dailyBest: {} };
  const b = await openMagitech({
    start: false,
    saved: {
      'raid:adventPack:v4': JSON.stringify({ savedAt: Date.parse(before), revision: 3, months: manifest.months, packs }),
      [magitechKey('raid:advent:v2')]: JSON.stringify(progress),
      [magitechKey('raid:adventSouvenirsBackup:v1')]: JSON.stringify({ '2027-spring': { id: 'title_first_thaw', chosenAt: springAt } }),
    },
    setup(w) { wardrobeClock(w, before); w.fetch = () => Promise.reject(new Error('offline')); },
  });
  let saved, chosenAt;
  try {
    assert.equal(b.raid.readCosmeticsState().souvenirs['2027-spring'].id, 'title_first_thaw');
    assert.equal(b.raid.chooseAdventSouvenir('title_horizon_watcher').ok, true);
    chosenAt = b.raid.readCosmeticsState().souvenirs['2027-summer'].chosenAt;
    saved = raidStorage(b.dom.window);
    assert.equal(JSON.parse(saved[magitechKey('raid:adventSouvenirsBackup:v3')])['2027-summer'].chosenAt, chosenAt);
    const old = JSON.parse(saved[magitechKey('raid:cosmetics:v1')]);
    old.unlocked = old.unlocked.filter(id => !['title_horizon_watcher', 'frame_thunder_horizon'].includes(id));
    delete old.souvenirs['2027-summer'];
    saved[magitechKey('raid:cosmetics:v1')] = JSON.stringify(old);
    // #136 may rewrite its old backup when it saves another known choice.
    saved[magitechKey('raid:adventSouvenirsBackup:v1')] = JSON.stringify({ '2027-spring': { id: 'title_first_thaw', chosenAt: springAt } });
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
  const repaired = await openMagitech({
    start: false, url: 'https://raid.test/?adventBase=off', saved,
    setup(w) { wardrobeClock(w, after); w.fetch = () => Promise.reject(new Error('offline')); },
  });
  try {
    const r = repaired.raid, cos = r.readCosmeticsState();
    assert.ok(cos.unlocked.includes('title_horizon_watcher'));
    assert.ok(cos.unlocked.includes('frame_thunder_horizon'));
    assert.equal(cos.souvenirs['2027-summer'].chosenAt, chosenAt);
    assert.equal(cos.souvenirs['2027-spring'].chosenAt, springAt);
    assert.equal(r.isAdventCosmeticAvailable('title_horizon_watcher', cos.souvenirs), true);
    assert.equal(r.isAdventCosmeticAvailable('frame_thunder_horizon', cos.souvenirs), false);
    assert.equal(r.readAdventState().events['2027-08'].days['25'].claimed, true);
    assert.deepEqual(repaired.errors, []);
  } finally { repaired.dom.window.close(); }
});

test('summer/autumn Daily Top: a frozen offline fight selects its real board and the player can switch rules in ru/en', async () => {
  const { manifest, packs } = summerAutumnFixtures();
  const date = '2027-06-06', now = `${date}T12:00:00Z`, calls = [];
  let releasePack;
  const setup = win => {
    wardrobeClock(win, now);
    win.Telegram = { WebApp: { initData: 'user=%7B%22id%22%3A9001%7D&hash=ok', ready() {}, expand() {} } };
    win.fetch = async (url, options = {}) => {
      const parsed = new URL(String(url), win.location.href);
      calls.push({ url: parsed, body: options.body ? JSON.parse(options.body) : null });
      if (parsed.pathname.endsWith('/2027-06.json')) return new Promise(resolve => {
        releasePack = () => resolve({ ok: true, status: 200, json: async () => packs['2027-06'] });
      });
      if (parsed.pathname.endsWith('/manifest-v3.json')) return { ok: true, status: 200, json: async () => manifest };
      if (parsed.pathname === '/api/raid/daily/v3/submit') return {
        ok: true, status: 200, json: async () => ({ ok: true, rank: 1, total_players: 1, ruleset: 'legacy' }),
      };
      if (parsed.pathname === '/api/raid/daily/v3/leaderboard') {
        const challenge = parsed.searchParams.get('daily_challenge');
        const entry = { rank: 1, tg_id: 9001, display_name: challenge ? 'Fast Pilot' : 'Ordinary Pilot',
          class_id: 'mage', score: challenge ? 100 : 200, turn: 50, kills: 10, won: false, is_me: true };
        return { ok: true, status: 200, json: async () => ({
          ok: true, daily_date: date, daily_challenge: challenge, available_challenges: ['', 'fast_boss'],
          ruleset: challenge ? 'current' : 'legacy', entries: [entry], me: entry, total_players: 1,
        }) };
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    };
  };
  const partial = { ...packs }; delete partial['2027-06'];
  const b = await openMagitech({
    start: false, url: 'https://raid.test/?api=https://api.example.test&adventBase=.',
    saved: { 'raid:adventPack:v4': JSON.stringify({ savedAt: Date.parse(now), revision: 3, months: manifest.months, packs: partial }) },
    setup,
  });
  let saved;
  try {
    const r = b.raid, doc = b.dom.window.document;
    // Start while the June pack is still in flight. When it arrives the new
    // contract is starred, but the actual fight must keep its original rules.
    const frozen = r.getDailyContract(date);
    assert.equal(frozen.dayNum, 6); assert.equal(frozen.starChallenge, '');
    r.newGame(frozen.seed, frozen);
    await until(() => typeof releasePack === 'function'); releasePack();
    await until(() => r.getDailyContract(date).starChallenge === 'fast_boss');
    assert.equal(r.state.dailyContract.starChallenge, '');
    assert.equal(r.state.dailyContract.targetTurn, 50);
    r.state.turn = 49; endBuiltRaid(r);
    await until(() => calls.some(c => c.url.pathname === '/api/raid/daily/v3/submit'));
    assert.equal(calls.find(c => c.url.pathname.endsWith('/v3/submit')).body.daily_challenge, '');
    r.openAdventModal('daily_top');
    await until(() => doc.querySelector('.daily-top-rule-select') && doc.querySelector('.daily-top-list').textContent.includes('Ordinary Pilot'));
    let select = doc.querySelector('.daily-top-rule-select');
    assert.equal(select.value, '');
    assert.match(select.options[0].textContent, /Обычный контракт.*последний бой/);
    assert.match(doc.querySelector('.daily-top-rules p').textContent, /других условий/);
    select.value = 'fast_boss'; select.dispatchEvent(new b.dom.window.Event('change', { bubbles: true }));
    await until(() => doc.querySelector('.daily-top-list').textContent.includes('Fast Pilot'));
    assert.ok(calls.some(c => c.url.pathname.endsWith('/v3/leaderboard') && c.url.searchParams.get('daily_challenge') === 'fast_boss'));
    r.setLanguage('en');
    await until(() => doc.querySelector('.daily-top-rule-select')?.options[0].textContent.includes('last run'));
    select = doc.querySelector('.daily-top-rule-select');
    assert.match(select.options[0].textContent, /Ordinary contract.*last run/);
    assert.match(select.options[1].textContent, /Early boss/);
    assert.equal(select.value, 'fast_boss');
    saved = raidStorage(b.dom.window);
    assert.equal(JSON.parse(saved[magitechKey('raid:dailyTopRuleHistory:v1')])[date], '');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
  const restarted = await openMagitech({
    start: false, url: 'https://raid.test/?api=https://api.example.test&adventBase=off', saved, setup,
  });
  try {
    const doc = restarted.dom.window.document;
    restarted.raid.openAdventModal('daily_top');
    await until(() => doc.querySelector('.daily-top-rule-select') && doc.querySelector('.daily-top-list').textContent.includes('Ordinary Pilot'));
    assert.equal(doc.querySelector('.daily-top-rule-select').value, '', 'last played rule survives reload, not the temporary UI selection');
    assert.deepEqual(restarted.errors, []);
  } finally { restarted.dom.window.close(); }
});

test('summer/autumn Advent compatibility: old clients can add missing cached packs while the new client is offline', async () => {
  const { manifest, packs } = summerAutumnFixtures(), spring = springAdventFixtures();
  const now = '2027-06-02T12:00:00Z';
  const newestMarch = { ...packs['2027-03'], label: 'newest cached March' };
  const olderMarch = { ...packs['2027-03'], label: 'older cached March' };
  const v4 = JSON.stringify({ savedAt: Date.parse(now), revision: 3, months: manifest.months, packs: {
    '2027-02': { id: '2027-02', rewards: [] }, // corrupt entry must not mask a valid earlier copy
    '2027-03': newestMarch, '2027-06': packs['2027-06'],
  } });
  const v3 = JSON.stringify({ savedAt: Date.parse(now), revision: 2, months: spring.manifest.months, packs: {
    '2027-03': olderMarch, '2027-05': packs['2027-05'],
  } });
  const v2 = JSON.stringify({ savedAt: Date.parse(now), months: spring.manifest.months, packs: {
    '2027-02': packs['2027-02'],
  } });
  const b = await openMagitech({
    start: false, url: 'https://raid.test/?api=off&adventBase=off',
    saved: { 'raid:adventPack:v4': v4, 'raid:adventPack:v3': v3, 'raid:adventPack:v2': v2 },
    setup(w) { wardrobeClock(w, now); w.fetch = () => Promise.reject(new Error('offline')); },
  });
  try {
    const r = b.raid;
    assert.equal(r.getAdventMonthFor('2027-06-02').rewards.length, 25);
    assert.equal(r.getAdventMonthFor('2027-03-02').label, 'newest cached March', 'a newer valid pack wins');
    assert.equal(r.getAdventMonthFor('2027-05-02').rewards.length, 25, 'a pack downloaded later by #136 remains available');
    assert.equal(r.getAdventMonthFor('2027-02-02').rewards.length, 25, 'an intact older pack repairs a corrupt newer copy');
    assert.equal(b.dom.window.localStorage.getItem('raid:adventPack:v3'), v3);
    assert.equal(b.dom.window.localStorage.getItem('raid:adventPack:v2'), v2);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('summer/autumn Advent compatibility: a later old-client souvenir joins the new backup without erasing summer', async () => {
  const summerAt = Date.parse('2027-08-30T12:00:00Z');
  const springAt = Date.parse('2028-05-30T12:00:00Z');
  const v1 = JSON.stringify({ '2028-spring': { id: 'title_first_thaw', chosenAt: springAt } });
  const b = await openMagitech({
    start: false, url: 'https://raid.test/?api=off&adventBase=off',
    saved: {
      [magitechKey('raid:advent:v2')]: JSON.stringify({ events: {
        '2027-03': { days: { '1': { completed: true, claimed: true, bestTurn: 50 } } },
        '2027-08': { days: { '1': { completed: true, claimed: true, bestTurn: 50 } } },
      }, dailyBest: {} }),
      [magitechKey('raid:adventSouvenirsBackup:v2')]: JSON.stringify({
        '2027-summer': { id: 'title_horizon_watcher', chosenAt: summerAt },
      }),
      [magitechKey('raid:adventSouvenirsBackup:v1')]: v1,
    },
    setup(w) { wardrobeClock(w, '2028-06-05T12:00:00Z'); w.fetch = () => Promise.reject(new Error('offline')); },
  });
  try {
    const cos = b.raid.readCosmeticsState();
    assert.equal(cos.souvenirs['2027-summer'].chosenAt, summerAt);
    assert.equal(cos.souvenirs['2028-spring'].chosenAt, springAt);
    assert.ok(cos.unlocked.includes('title_first_thaw') && cos.unlocked.includes('title_horizon_watcher'));
    assert.equal(b.dom.window.localStorage.getItem(magitechKey('raid:adventSouvenirsBackup:v1')), v1, 'old backup is read-only');
    const backup = JSON.parse(b.dom.window.localStorage.getItem(magitechKey('raid:adventSouvenirsBackup:v3')));
    assert.equal(backup['2027-summer'].chosenAt, summerAt);
    assert.equal(backup['2028-spring'].chosenAt, springAt);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

// The annual cycle is built into the real page: first-time offline players do
// not depend on a 2028 JSON having been published or cached.
test('annual Advent: every month continues offline across UTC, leap years and independent archives', async () => {
  const { manifest, packs } = summerAutumnFixtures();
  let setNow;
  const b = await openMagitech({
    start: false,
    url: 'https://raid.test/lunapark-raid-magitech.html?adventBase=off',
    saved: {
      'raid:adventPack:v4': JSON.stringify({ savedAt: Date.parse('2027-11-30T23:59:00Z'), revision: 3, months: manifest.months, packs }),
      [magitechKey('raid:advent:v2')]: JSON.stringify({ events: {
        '2027-11': { days: { '1': { completed: true, claimed: true, claimedAt: Date.parse('2027-11-01T12:00:00Z') } } },
        '2026-12': { days: { '2': { completed: true, claimed: true, claimedAt: Date.parse('2026-12-02T12:00:00Z') } } },
      }, dailyBest: {} }),
    },
    setup(w) { setNow = mutableAdventClock(w, '2027-11-30T23:59:59Z'); w.fetch = () => Promise.reject(new Error('offline')); },
  });
  const r = b.raid, doc = b.dom.window.document;
  try {
    r.openAdventModal('contract');
    assert.equal(r.getAdventMonth().id, '2027-11');
    setNow('2027-12-01T00:00:00Z');
    assert.equal(r.getAdventMonth().id, '2027-12');
    assert.equal(doc.querySelectorAll('.advent-cell').length, 25);
    assert.equal(doc.querySelectorAll('.advent-cell.is-future').length, 24);
    assert.match(doc.querySelector('.advent-month-row h4').textContent, /2027/);
    for (const year of [2028, 2029]) {
      for (let n = 1; n <= 12; n++) {
        const id = `${year}-${String(n).padStart(2, '0')}`;
        const month = r.getAdventMonthFor(`${id}-15`);
        assert.equal(month.id, id);
        assert.equal(month.rewards.length, 25);
        assert.equal(month.rewards.filter(day => day.kind === 'rotation').length, 11, id);
        assert.equal(month.rewards.filter(day => day.kind === 'trophy').length, 3, id);
        assert.equal(month.rewards.filter(day => day.kind === 'lore').length, 2, id);
        assert.equal(Array.from({ length: 25 }, (_, i) => r.getAdventStarInfo(i + 1, month)).filter(Boolean).length, 9, id);
        assert.deepEqual(Array.from(month.rewards, d => d.day), Array.from({ length: 25 }, (_, i) => i + 1));
      }
    }
    assert.equal(r.getAdventMonthFor('2028-02-29').to, '2028-02-29');
    assert.equal(r.getAdventMonthFor('2100-02-28').to, '2100-02-28', 'century 2100 is not a leap year');
    assert.equal(r.getDailyContract('2028-02-09').starChallenge, 'double_boss');
    assert.equal(r.getDailyContract('2028-02-29').dayNum, null);
    assert.equal(r.getAdventMonthState('2026-12').days['2'].claimed, true);
    assert.equal(r.getAdventMonthState('2027-11').days['1'].claimed, true);
    assert.deepEqual(Object.keys(r.getAdventMonthState('2027-12').days), [], 'new cycle never inherits old claims');
    setNow('2028-01-01T00:00:00Z');
    assert.equal(r.getAdventMonth().id, '2028-01');
    assert.equal(doc.querySelectorAll('.advent-cell.is-future').length, 24);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('annual Advent: rotation grants an unowned eligible item or one capsule, and repeats preserve the first stamp', async () => {
  const allCompleted = Object.fromEntries(Array.from({ length: 25 }, (_, i) => [String(i + 1), { bestTurn: 60, completed: true }]));
  const clock = '2028-03-25T12:00:00Z';
  const saved = {
    [magitechKey('raid:cosmetics:v1')]: JSON.stringify({ unlocked: ['frame_first_thaw'], stamps: { frame_first_thaw: 2027 }, equipped: {} }),
    [magitechKey('raid:advent:v2')]: JSON.stringify({ events: { '2028-03': { days: allCompleted } }, dailyBest: {} }),
  };
  const open = more => openMagitech({ start: false, saved: { ...saved, ...more },
    setup(w) { wardrobeClock(w, clock); w.fetch = () => Promise.reject(new Error('offline')); } });
  const b = await open();
  try {
    const r = b.raid, doc = b.dom.window.document, month = r.getAdventMonthFor('2028-03-25');
    const rotation = month.rewards.find(day => day.kind === 'rotation').day;
    r.openAdventModal('contract', rotation, month.id);
    assert.match(doc.querySelector('.ahc-reward-preview').textContent, /вещь этого сезона.*капсула/i);
    const result = r.claimAdventDay(rotation, month.id);
    assert.equal(result.ok, true);
    assert.equal(result.capsuleAwarded, false);
    assert.equal(result.newlyUnlocked.length, 1);
    const [id] = result.newlyUnlocked;
    const catalog = require('./content/advent/cosmetic_catalog.json');
    assert.equal(catalog[id], '2027-03', 'the first spring month never grants April/May or an annual unique');
    assert.equal(r.readCosmeticsState().stamps[id], 2028, 'first acquisition year, not first release year');
    const receipt = r.readAdventState().events['2028-03'].days[String(rotation)];
    assert.ok(receipt.rewardIds.includes(id));
    assert.equal(receipt.rewardClaimedAt[id], Date.parse(clock), 'the grant and its timestamp travel together');
    assert.equal(r.claimAdventDay(rotation, month.id).reason, 'already_claimed');
    const repeated = r.claimAdventDay(25, month.id);
    assert.equal(repeated.ok, true);
    assert.equal(repeated.capsuleAwarded, true, 'the already-owned finale pays a capsule');
    assert.equal(r.readCosmeticsState().stamps.frame_first_thaw, 2027);
    assert.equal(r.readAdventState().events['2028-03'].days['25'].trophyClaimed, true);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }

  const catalog = require('./content/advent/cosmetic_catalog.json');
  const allMarch = Object.keys(catalog).filter(id => catalog[id] === '2027-03');
  const veteran = await open({ [magitechKey('raid:cosmetics:v1')]: JSON.stringify({
    unlocked: allMarch, stamps: Object.fromEntries(allMarch.map(id => [id, 2027])), equipped: {},
  }) });
  try {
    const r = veteran.raid, month = r.getAdventMonthFor('2028-03-25');
    const rotation = month.rewards.find(day => day.kind === 'rotation').day;
    const result = r.claimAdventDay(rotation, month.id);
    assert.equal(result.ok, true);
    assert.equal(result.capsuleAwarded, true);
    assert.equal(result.newlyUnlocked.length, 0);
    assert.equal(r.readAdventState().events[month.id].days[String(rotation)].trophyClaimed, true);
    assert.equal(r.claimAdventDay(rotation, month.id).reason, 'already_claimed');
    assert.ok(Object.values(r.readCosmeticsState().stamps).every(year => year === 2027));
    assert.deepEqual(veteran.errors, []);
  } finally { veteran.dom.window.close(); }
});

test('annual Advent: a year-exclusive finale badge is separate from a repeated prize and can be a manual keepsake', async () => {
  let setNow;
  const b = await openMagitech({
    start: false,
    saved: {
      [magitechKey('raid:cosmetics:v1')]: JSON.stringify({
        unlocked: ['ribbon_snap_star', 'trail_sparkler'],
        stamps: { ribbon_snap_star: 2026 }, equipped: { trail: 'trail_sparkler' },
      }),
      // Ёлка кончилась 1 февраля 2027: след носится дальше только как её сувенир.
      [magitechKey('raid:seasonal')]: JSON.stringify({ treeRetire: { retiredAt: Date.UTC(2027, 1, 1), souvenirKind: 'trail', souvenirId: 'trail_sparkler', archivedTrails: [] } }),
      [magitechKey('raid:advent:v2')]: JSON.stringify({ events: {
        '2027-12': { days: { '25': { bestTurn: 60, completed: true } } },
      }, dailyBest: {} }),
    },
    setup(w) { setNow = mutableAdventClock(w, '2027-12-24T23:59:59Z'); w.fetch = () => Promise.reject(new Error('offline')); },
  });
  const r = b.raid, doc = b.dom.window.document;
  try {
    assert.equal(r.claimAdventDay(25, '2027-12').reason, 'future');
    setNow('2027-12-25T00:00:00Z');
    r.openAdventModal('contract', 25);
    assert.match(doc.querySelector('.ahc-reward-preview').textContent, /уникальный знак 2027/i);
    const result = r.claimAdventDay(25, '2027-12');
    assert.equal(result.ok, true);
    assert.equal(result.capsuleAwarded, true, 'one repeated regular item pays a capsule even alongside a new item and annual bonus');
    assert.ok(result.newlyUnlocked.includes('badge_advent_2027'));
    assert.ok(result.newlyUnlocked.includes('title_snap_lord'));
    assert.equal(r.readCosmeticsState().stamps.badge_advent_2027, 2027);
    assert.equal(r.readCosmeticsState().stamps.title_snap_lord, 2027);
    assert.equal(r.readCosmeticsState().stamps.ribbon_snap_star, 2026);
    assert.equal(r.equipCosmetic('badge', 'badge_advent_2027'), true);
    r.openAdventModal('wardrobe');
    wardrobeTabByLabel(doc, /Значки|Badges/);
    assert.match(doc.querySelector('[data-cosmetic-id="badge_advent_2027"]').textContent, /2027.*с 2027/i);
    setNow('2028-01-01T00:00:00Z');
    assert.equal(r.claimAdventDay(25, '2027-12').reason, 'closed');
    setNow('2028-02-27T00:00:00Z');
    assert.equal(r.chooseAdventSouvenir('badge_advent_2027').ok, true);
    setNow('2028-03-05T00:00:00Z');
    assert.equal(r.getActiveCosmeticsState().equipped.badge, 'badge_advent_2027');
    assert.equal(r.getActiveCosmeticsState().equipped.trail, 'trail_sparkler', 'independent event equipment is untouched');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }

  const fresh = await openMagitech({ start: false,
    saved: { [magitechKey('raid:advent:v2')]: JSON.stringify({ events: {
      '2028-12': { days: { '25': { bestTurn: 60, completed: true } } },
    }, dailyBest: {} }) },
    setup(w) { wardrobeClock(w, '2028-12-25T12:00:00Z'); w.fetch = () => Promise.reject(new Error('offline')); },
  });
  try {
    const result = fresh.raid.claimAdventDay(25, '2028-12');
    assert.equal(result.ok, true);
    assert.ok(result.newlyUnlocked.includes('badge_advent_2028'));
    assert.equal(fresh.raid.readCosmeticsState().unlocked.includes('badge_advent_2027'), false, 'a missed annual badge never rotates back');
    assert.equal(fresh.raid.claimAdventDay(25, '2027-12').reason, 'closed');
    assert.deepEqual(fresh.errors, []);
  } finally { fresh.dom.window.close(); }
});

test('annual Advent: legacy claims, offline downgrade and cloud conflicts preserve stamps without guessing', async () => {
  const now = '2028-03-25T12:00:00Z';
  const b = await openMagitech({ start: false,
    saved: {
      [magitechKey('raid:cosmetics:v1')]: JSON.stringify({ unlocked: ['badge_bell'], equipped: {} }),
      [magitechKey('raid:adventStampsBackup:v1')]: '{"__proto__":2027,"constructor":2027,"frame_first_thaw":2028}',
      [magitechKey('raid:advent:v2')]: JSON.stringify({ events: {
        '2026-12': { days: {
          '5': { claimed: true, completed: true, claimedAt: Date.parse('2026-12-05T12:00:00Z') },
          '25': { claimed: true, completed: true, claimedAt: Date.parse('2026-12-25T12:00:00Z') },
        } },
        '2027-03': { days: {
          '1': { claimed: true, completed: true, claimedAt: Date.parse('2027-03-01T12:00:00Z') },
          '2': { claimed: true, completed: true },
          '5': { claimed: true, completed: true, claimedAt: 1 },
        } },
        '2028-03': { days: { '1': { completed: true, bestTurn: 60 } } },
      }, dailyBest: {} }),
    },
    setup(w) { wardrobeClock(w, now); w.fetch = () => Promise.reject(new Error('offline')); },
  });
  let saved;
  try {
    const r = b.raid, cos = r.readCosmeticsState();
    assert.equal(cos.stamps.frame_frost, 2026);
    assert.equal(cos.stamps.title_first_thaw, 2027);
    assert.equal(cos.stamps.badge_advent_2026, 2026, 'a genuinely claimed old finale is honoured');
    assert.ok(cos.unlocked.includes('ribbon_first_stream'), 'undated old rewards still recover');
    assert.ok(cos.unlocked.includes('badge_first_drop'), 'invalid timestamps do not erase the reward');
    assert.equal(cos.stamps.ribbon_first_stream, undefined, 'missing claim time cannot invent a year');
    assert.equal(cos.stamps.badge_first_drop, undefined, 'an implausible old timestamp cannot invent a year');
    assert.equal(cos.stamps.badge_bell, undefined, 'ownership without dated evidence is not a fabricated stamp');
    assert.equal(cos.stamps.frame_first_thaw, 2028, 'inherited-key junk cannot discard a valid backup');
    assert.equal(Object.hasOwn(cos.stamps, '__proto__'), false);
    r.mergeCloudCosmeticsAndAdvent({ unlocked: ['frame_first_thaw'], stamps: { frame_first_thaw: 2028 } }, null);
    r.mergeCloudCosmeticsAndAdvent({ unlocked: [], stamps: { frame_first_thaw: 2027, badge_bell: 2024 } }, null);
    r.mergeCloudCosmeticsAndAdvent({ unlocked: [], equipped: {} }, null);
    assert.equal(r.readCosmeticsState().stamps.frame_first_thaw, 2027, 'earliest valid acquisition wins across devices');
    assert.equal(r.readCosmeticsState().stamps.badge_bell, undefined);
    saved = raidStorage(b.dom.window);
    const oldCos = JSON.parse(saved[magitechKey('raid:cosmetics:v1')]);
    oldCos.unlocked = oldCos.unlocked.filter(id => id !== 'badge_advent_2026');
    delete oldCos.stamps;
    saved[magitechKey('raid:cosmetics:v1')] = JSON.stringify(oldCos);
    const oldAdvent = JSON.parse(saved[magitechKey('raid:advent:v2')]);
    for (const bucket of Object.values(oldAdvent.events)) for (const rec of Object.values(bucket.days)) delete rec.rewardIds;
    saved[magitechKey('raid:advent:v2')] = JSON.stringify(oldAdvent);
  } finally { b.dom.window.close(); }
  const upgraded = await openMagitech({ start: false, saved,
    setup(w) { wardrobeClock(w, now); w.fetch = () => Promise.reject(new Error('offline')); },
  });
  try {
    const cos = upgraded.raid.readCosmeticsState();
    assert.ok(cos.unlocked.includes('badge_advent_2026'));
    assert.equal(cos.stamps.frame_first_thaw, 2027, 'profile-scoped backup survives an old rewrite');
    assert.equal(cos.stamps.badge_advent_2026, 2026);
    assert.equal(cos.stamps.badge_bell, undefined);
    assert.deepEqual(upgraded.errors, []);
  } finally { upgraded.dom.window.close(); }
});

test('annual Advent: concurrent cloud claims never attach one device’s date to another item', async () => {
  const early = Date.parse('2028-03-01T12:00:00Z');
  const later = Date.parse('2028-03-02T12:00:00Z');
  const local = { claimed: true, completed: true, claimedAt: early,
    rewardIds: ['title_bridge_builder'], rewardClaimedAt: { title_bridge_builder: early, badge_first_drop: early } };
  const remote = { claimed: true, completed: true, claimedAt: 1,
    rewardIds: ['badge_first_drop', 'ribbon_first_stream', 'title_bridge_builder'],
    rewardClaimedAt: { badge_first_drop: 1, ribbon_first_stream: later, title_bridge_builder: later } };
  for (const [first, second] of [[local, remote], [remote, local]]) {
    const b = await openMagitech({ start: false,
      saved: { [magitechKey('raid:advent:v2')]: JSON.stringify({ events: {
        '2028-03': { days: { '1': first } },
      }, dailyBest: {} }) },
      setup(w) { wardrobeClock(w, '2028-03-25T12:00:00Z'); w.fetch = () => Promise.reject(new Error('offline')); },
    });
    try {
      const r = b.raid;
      assert.equal(r.getAdventMonthFor('2028-03-01').rewards[0].kind, 'rotation');
      r.mergeCloudCosmeticsAndAdvent(null, { events: { '2028-03': { days: { '1': second } } } });
      let rec = r.readAdventState().events['2028-03'].days['1'];
      const cos = r.readCosmeticsState();
      assert.equal(rec.claimedAt, early, 'an invalid earlier day timestamp cannot displace a valid one');
      assert.equal(rec.rewardClaimedAt.title_bridge_builder, early, 'same-item claims choose the earliest valid timestamp');
      assert.equal(rec.rewardClaimedAt.ribbon_first_stream, later, 'a different valid receipt keeps its own timestamp');
      assert.equal(rec.rewardClaimedAt.badge_first_drop, undefined, 'another source cannot lend its date to an undated ID');
      assert.ok(cos.unlocked.includes('badge_first_drop'), 'an undated valid receipt still restores ownership');
      assert.equal(cos.stamps.badge_first_drop, undefined, 'missing per-item evidence must not invent a year');
      assert.equal(cos.stamps.title_bridge_builder, 2028);
      assert.equal(cos.stamps.ribbon_first_stream, 2028);
      // A subsequent finished Daily run rewrites this day; it must keep receipts.
      const contract = r.getDailyContract('2028-03-01');
      r.newGame(contract.seed, contract); r.state.turn = 49; endBuiltRaid(r);
      await until(() => b.dom.window.document.querySelector('#modal.show .gdc-text'));
      rec = r.readAdventState().events['2028-03'].days['1'];
      assert.equal(rec.rewardClaimedAt.title_bridge_builder, early);
      assert.equal(rec.rewardClaimedAt.ribbon_first_stream, later);
      assert.equal(rec.rewardClaimedAt.badge_first_drop, undefined);
      assert.deepEqual(b.errors, []);
    } finally { b.dom.window.close(); }
  }
});

for (const lang of ['ru', 'en']) test(`annual Advent: public Daily Top and pilot appearance show individual stamps in ${lang}`, async () => {
  const entry = { rank: 1, tg_id: 31, display_name: 'Пилот <A>', class_id: 'mage', score: 1200, turn: 50,
    badge: 'badge_first_drop', badge_year: 2028, title: 'title_first_thaw', title_year: 2027,
    frame: 'frame_first_thaw', frame_year: 2029, is_me: false };
  const b = await openMagitech({ start: false, url: 'https://raid.test/lunapark-raid-magitech.html?api=https://api.example.test',
    setup(w) {
      wardrobeClock(w, '2028-03-15T12:00:00Z');
      w.fetch = async url => String(url).includes('/api/raid/daily/v3/leaderboard')
        ? { ok: true, status: 200, json: async () => ({ ok: true, entries: [entry], total_players: 1 }) }
        : { ok: false, status: 404, json: async () => ({ ok: false }) };
    },
  });
  try {
    const r = b.raid, doc = b.dom.window.document;
    r.setLanguage(lang);
    r.openAdventModal('daily_top');
    await until(() => doc.querySelector('.daily-top-list .lb-row'));
    const row = doc.querySelector('.daily-top-list .lb-row');
    const since = lang === 'en' ? /since 2028/i : /с 2028/i;
    assert.match(row.querySelector('.lb-cos-stamp').textContent, since);
    assert.match(row.querySelector('.lb-cos-title').textContent, lang === 'en' ? /since 2027/i : /с 2027/i);
    assert.match(row.querySelector('.lb-cos-frame').textContent, lang === 'en' ? /since 2029/i : /с 2029/i);
    assert.ok(row.querySelector('.lb-cos-frame-art').getAttribute('style').includes('--frame-art-first-thaw'));
    const details = row.querySelector('.lb-pilot-profile');
    details.querySelector('summary').click();
    assert.equal(details.open, true);
    assert.equal(details.querySelectorAll('li').length, 3);
    assert.match(details.textContent, /2027/);
    assert.match(details.textContent, /2028/);
    assert.match(details.textContent, /2029/);
    assert.equal(row.querySelector('h4').textContent, 'Пилот <A>');
    assert.equal(row.querySelector('h4').children.length, 0, 'public name is escaped');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('annual Advent: an impossible January claim cannot invent a December badge stamp', async () => {
  const b = await openMagitech({ start: false,
    saved: { [magitechKey('raid:advent:v2')]: JSON.stringify({ events: {
      '2027-12': { days: { '25': { claimed: true, completed: true,
        claimedAt: Date.parse('2028-01-02T12:00:00Z'),
        rewardIds: ['badge_advent_2027', 'badge_advent_2028', 'title_first_shoot'],
      } } },
    }, dailyBest: {} }) },
    setup(w) { wardrobeClock(w, '2028-03-25T12:00:00Z'); w.fetch = () => Promise.reject(new Error('offline')); },
  });
  try {
    const r = b.raid, cos = r.readCosmeticsState();
    assert.ok(cos.unlocked.includes('badge_advent_2027'));
    assert.equal(cos.stamps.badge_advent_2027, undefined, 'December is not a seasonal catch-up month');
    assert.equal(cos.unlocked.includes('badge_advent_2028'), false, 'cannot recover another year from this finale');
    assert.equal(cos.unlocked.includes('title_first_shoot'), false, 'a malformed receipt cannot invent an unrelated seasonal item');
    // Cloud merge invokes repair again after applying the remote profile.
    r.mergeCloudCosmeticsAndAdvent({ unlocked: ['badge_advent_2027'], stamps: { badge_advent_2027: 2028 } }, null);
    assert.equal(r.readCosmeticsState().stamps.badge_advent_2027, 2028, 'an explicitly recorded later stamp survives cloud merge');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

for (const lang of ['ru', 'en']) test(`annual Advent: global and weekly tops render public appearance safely in ${lang}`, async () => {
  const appearance = { badge: 'badge_advent_2027', badge_year: 2028,
    title: 'title_first_thaw', title_year: 2027, frame: 'frame_first_thaw', frame_year: 2029 };
  const entry = { ...appearance, rank: 1, tg_id: 31, display_name: 'Pilot <script>x</script>',
    class_id: 'mage', score: 1200, turn: 50, wins: 3, total_margin: 200, is_me: false };
  const hostile = { ...entry, rank: 2, badge: '<svg onload=alert(1)>', badge_year: '2027<script>',
    title: '<img src=x>', frame: '<img src=x>', display_name: '<img src=x onerror=alert(1)>' };
  const inherited = { ...entry, rank: 3, badge: '__proto__', title: 'constructor', frame: '__proto__' };
  const b = await openMagitech({ start: false, url: 'https://raid.test/?api=https://api.example.test',
    setup(w) {
      wardrobeClock(w, '2028-03-15T12:00:00Z');
      w.fetch = async url => String(url).includes('/api/raid/leaderboard') || String(url).includes('/api/raid/challenges/leaderboard')
        ? { ok: true, status: 200, json: async () => ({ ok: true, entries: [entry, hostile, inherited], total_players: 3, week_key: '2028-W11' }) }
        : { ok: false, status: 404, json: async () => ({ ok: false }) };
    },
  });
  try {
    const r = b.raid, doc = b.dom.window.document;
    r.setLanguage(lang);
    doc.querySelector('#history-section').value = 'leaderboard';
    r.openRunHistory();
    await until(() => doc.querySelectorAll('#history-body .lb-row').length === 3);
    const checkRows = () => {
      const rows = doc.querySelectorAll('#history-body .lb-row'), row = rows[0];
      assert.match(row.querySelector('.lb-cos-badge').textContent, /2027/);
      assert.match(row.querySelector('.lb-cos-stamp').textContent, lang === 'en' ? /since 2028/i : /с 2028/i);
      assert.match(row.querySelector('.lb-cos-title').textContent, /2027/);
      assert.match(row.querySelector('.lb-cos-frame').textContent, /2029/);
      const details = row.querySelector('.lb-pilot-profile');
      details.querySelector('summary').click();
      assert.equal(details.open, true);
      assert.equal(details.querySelectorAll('li').length, 3);
      assert.equal(row.querySelector('h4').textContent, 'Pilot <script>x</script>');
      assert.equal(row.querySelector('h4').children.length, 0);
      assert.equal(rows[1].querySelector('h4').children.length, 0, 'unknown IDs and hostile names cannot inject markup');
      assert.equal(rows[1].querySelector('.lb-pilot-profile'), null);
      assert.equal(rows[1].querySelector('.lb-cos-frame'), null);
      assert.equal(rows[2].querySelector('.lb-pilot-profile'), null, 'inherited property names are not cosmetics');
      assert.equal(rows[2].querySelector('.lb-cos-frame'), null);
    };
    checkRows();
    r.openBeerChallengesTab();
    await until(() => doc.querySelectorAll('#history-body .beer-lb-row').length === 3);
    checkRows();
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('annual Advent: the winter crossing into a leap year keeps only February catch-up and a manual keepsake', async () => {
  let setNow;
  const completed = Object.fromEntries(Array.from({ length: 25 }, (_, i) => [String(i + 1), { completed: true, bestTurn: 60 }]));
  const b = await openMagitech({ start: false,
    saved: {
      [magitechKey('raid:cosmetics:v1')]: JSON.stringify({ unlocked: ['badge_advent_2027'], stamps: { badge_advent_2027: 2027 }, equipped: {} }),
      [magitechKey('raid:advent:v2')]: JSON.stringify({ events: {
        '2027-12': { days: { '25': { completed: true, claimed: true, claimedAt: Date.parse('2027-12-25T12:00:00Z'), rewardIds: ['badge_advent_2027'] } } },
        '2028-01': { days: { '1': { completed: true, bestTurn: 60 } } },
        '2028-02': { days: completed },
      }, dailyBest: {} }),
    },
    setup(w) { setNow = mutableAdventClock(w, '2028-03-04T23:59:59Z'); w.fetch = () => Promise.reject(new Error('offline')); },
  });
  try {
    const r = b.raid, feb = r.getAdventMonthFor('2028-02-29'), jan = r.getAdventMonthFor('2028-01-20');
    assert.equal(feb.id, '2028-02');
    assert.equal(feb.to, '2028-02-29');
    assert.equal(r.getAdventDayAccess(1, jan).reason, 'closed');
    assert.equal(r.getAdventDayAccess(25, feb).reason, 'sequence');
    assert.equal(r.chooseAdventSouvenir('badge_advent_2027').ok, true);
    for (let day = 1; day <= 25; day++) {
      assert.equal(r.getAdventDayAccess(day, feb).allowed, true, `window ${day} follows the previous claim`);
      const result = r.claimAdventDay(day, feb.id);
      assert.equal(result.ok, true);
      for (const id of result.newlyUnlocked) assert.equal(r.readCosmeticsState().stamps[id], 2028);
    }
    assert.equal(r.readAdventState().events['2028-01'].days['1'].claimed, false);
    assert.equal(Object.values(r.readAdventState().events['2028-02'].days).filter(day => day.claimed).length, 25);
    setNow('2028-03-05T00:00:00Z');
    assert.equal(r.getAdventDayAccess(1, feb).reason, 'closed');
    assert.equal(r.isAdventCosmeticAvailable('badge_advent_2027', r.readCosmeticsState().souvenirs), true);
    assert.equal(r.readCosmeticsState().stamps.badge_advent_2027, 2027);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('annual Advent: an old v2 souvenir rewrite cannot erase an exclusive keepsake', async () => {
  const at = '2028-02-28T12:00:00Z';
  const initial = {
    [magitechKey('raid:cosmetics:v1')]: JSON.stringify({
      unlocked: ['badge_advent_2027', 'title_first_thaw'],
      stamps: { badge_advent_2027: 2027, title_first_thaw: 2027 }, equipped: {},
    }),
    [magitechKey('raid:adventSouvenirsBackup:v2')]: JSON.stringify({
      '2027-spring': { id: 'title_first_thaw', chosenAt: Date.parse('2027-05-30T12:00:00Z') },
    }),
  };
  const open = (now, saved) => openMagitech({ start: false, url: 'https://raid.test/?api=off&adventBase=off', saved,
    setup(w) { wardrobeClock(w, now); w.fetch = () => Promise.reject(new Error('offline')); } });
  const b = await open(at, initial);
  let saved, choice;
  try {
    assert.equal(b.raid.chooseAdventSouvenir('badge_advent_2027').ok, true);
    choice = b.raid.readCosmeticsState().souvenirs['2028-winter'];
    saved = raidStorage(b.dom.window);
    assert.equal(JSON.parse(saved[magitechKey('raid:adventSouvenirsBackup:v3')])['2028-winter'].chosenAt, choice.chosenAt);
    const old = JSON.parse(saved[magitechKey('raid:cosmetics:v1')]);
    old.unlocked = old.unlocked.filter(id => id !== 'badge_advent_2027');
    delete old.stamps;
    delete old.souvenirs['2028-winter'];
    saved[magitechKey('raid:cosmetics:v1')] = JSON.stringify(old);
    // #137 can rewrite v2 with only the IDs it knows.
    saved[magitechKey('raid:adventSouvenirsBackup:v2')] = JSON.stringify({
      '2028-spring': { id: 'title_first_thaw', chosenAt: Date.parse('2028-05-30T12:00:00Z') },
    });
  } finally { b.dom.window.close(); }
  const restored = await open('2028-06-05T12:00:00Z', saved);
  try {
    const cos = restored.raid.readCosmeticsState();
    assert.ok(cos.unlocked.includes('badge_advent_2027'));
    assert.equal(cos.stamps.badge_advent_2027, 2027);
    assert.equal(cos.souvenirs['2028-winter'].id, 'badge_advent_2027');
    assert.equal(cos.souvenirs['2028-winter'].chosenAt, choice.chosenAt);
    assert.equal(cos.souvenirs['2028-spring'].id, 'title_first_thaw', 'a later old-client choice is also imported');
    assert.equal(restored.raid.isAdventCosmeticAvailable('badge_advent_2027', cos.souvenirs), true);
    assert.deepEqual(restored.errors, []);
  } finally { restored.dom.window.close(); }
});

test('app update notice: never offers a stable APK to debug builds', async () => {
  for (const nativeInfo of [
    // Older APKs do not report debugBuild, but their Gradle suffix identifies them.
    { versionName: '1.2.3-debug-debug', flavor: 'direct', selfUpdate: true, canInstallApk: true },
    // Newer bridges report the build type explicitly.
    { versionName: '1.2.5', debugBuild: true, flavor: 'direct', selfUpdate: true, canInstallApk: true },
  ]) {
    const fetchCalls = [];
    const b = await openMagitech({
      start: false,
      url: 'https://raid.test/?api=https://api.example.test',
      setup: window => {
        window.fetch = url => {
          fetchCalls.push(String(url));
          return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({
            ok: true, version: '1.2.5', update_available: true,
            filename: 'raid-1.2.5-direct-release.apk',
            download_url: 'https://github.com/boozygrimm/Expertbot/releases/download/apk-v1.2.5/raid-1.2.5-direct-release.apk',
          }) });
        };
        window.RaidAndroid = { getOtaStatusJson: () => JSON.stringify(nativeInfo) };
      },
    });
    try {
      await new Promise(resolve => setTimeout(resolve, 300));
      const doc = b.dom.window.document;
      assert.equal(fetchCalls.some(url => url.includes('/api/raid/android/release')), false,
        `debug builds do not query the stable APK release channel: ${fetchCalls.join(', ')}`);
      assert.equal(doc.querySelector('#android-apk-banner').hidden, true,
        'no stable release banner is shown for a debug install');
      doc.querySelector('#android-apk-apply-btn').click();
      assert.equal(doc.querySelector('#app-update-modal').hidden, true,
        'the debug app cannot open a stable-release update dialog');
      assert.deepEqual(b.errors, []);
    } finally { b.dom.window.close(); }
  }
});

test('app update notice: banner only when the API reports a newer build, dialog routes per flavor', async () => {
  const release = {
    ok: true, version: '1.2.3', update_available: true,
    filename: 'raid-1.2.3-direct-release.apk',
    download_url: 'https://github.com/boozygrimm/Expertbot/releases/download/apk-v1.2.3/raid-1.2.3-direct-release.apk',
    sums_url: 'https://github.com/boozygrimm/Expertbot/releases/download/apk-v1.2.3/SHA256SUMS.txt',
    release_url: 'https://github.com/boozygrimm/Expertbot/releases/tag/apk-v1.2.3',
  };
  const opened = [];
  const prepared = [];
  let installs = 0;
  const fetchCalls = [];
  const b = await openMagitech({
    start: false,
    // raid.test resolves to "offline" unless ?api= is explicit (cloud_api.js).
    url: 'https://raid.test/?api=https://api.example.test',
    setup: window => {
      window.fetch = (url, options) => {
        fetchCalls.push(String(url));
        if (String(url).includes('/api/raid/android/release')) {
          return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(release) });
        }
        return Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) });
      };
      // Store build from the release that has a real in-place installer.
      window.RaidAndroid = {
        getOtaStatusJson: () => JSON.stringify({
          versionName: '1.2.0', flavor: 'store', selfUpdate: false, canInstallApk: true,
        }),
        openApkReleasePage: url => opened.push(url),
        prepareApkUpdate: (version, url, filename, sums) => {
          prepared.push({ version, url, filename, sums });
          return true;
        },
        installApkUpdate: () => { installs += 1; },
      };
      window.open = url => { opened.push(url); return null; };
    },
  });
  try {
    const doc = b.dom.window.document;
    await until(() => !doc.querySelector('#android-apk-banner').hidden, 4000);
    assert.ok(fetchCalls.some(url => url.includes('/api/raid/android/release?installed=1.2.0')),
      'the check reports the installed version so the API decides');
    assert.equal(doc.querySelector('#android-apk-banner').hidden, false, 'banner shows for a newer build');
    assert.match(doc.querySelector('#android-apk-text').textContent, /1\.2\.3/, 'banner carries the new version');

    doc.querySelector('#android-apk-apply-btn').click();
    assert.equal(doc.querySelector('#app-update-modal').hidden, false, 'click opens the dialog, it does not update silently');
    assert.match(doc.querySelector('#app-update-body').textContent, /1\.2\.0/, 'dialog shows the installed version');
    assert.match(doc.querySelector('#app-update-body').textContent, /1\.2\.3/, 'dialog shows the available version');

    doc.querySelector('#app-update-go').click();
    assert.equal(doc.querySelector('#app-update-modal').hidden, true, 'dialog closes after the action');
    // A store build no longer sends the player to a page: it downloads the APK
    // and hands it to Android's installer, which asks "Update app?".
    assert.deepEqual(opened, [], 'no page and no browser is opened');
    assert.deepEqual(prepared, [{
      version: '1.2.3',
      url: 'https://github.com/boozygrimm/Expertbot/releases/download/apk-v1.2.3/raid-1.2.3-direct-release.apk',
      filename: 'raid-1.2.3-direct-release.apk',
      sums: 'https://github.com/boozygrimm/Expertbot/releases/download/apk-v1.2.3/SHA256SUMS.txt',
    }], 'the game hands the exact asset and its checksum to the native side');
    assert.equal(installs, 1, 'install is started after the target is armed');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('app update notice: the dialog really opens — .show, above the Garage, closable', async () => {
  // A .menu-modal is opacity:0 / pointer-events:none without .show, so setting
  // only `hidden = false` left the dialog invisible and untappable. And at
  // z-index 70 it painted UNDER the Garage (#class-picker, 90) that carries the
  // badge. Both defects made a badge tap look like nothing happened.
  const b = await openMagitech({
    start: false,
    url: 'https://raid.test/?api=https://api.example.test',
    setup: window => {
      window.fetch = url => String(url).includes('/api/raid/android/release')
        ? Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({
          ok: true, version: '1.2.3', update_available: true, installed: '1.2.2',
          filename: 'a.apk', download_url: 'https://example.test/a.apk',
          sums_url: 'https://example.test/s.txt', release_url: 'https://example.test/tag',
        }) })
        : Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) });
      window.RaidAndroid = {
        getOtaStatusJson: () => JSON.stringify({ ready: false, build: '', apkUpdate: false, apkVersion: '', versionName: '1.2.2' }),
        getAppVersion: () => '1.2.2', getFlavor: () => 'store',
        openExternalUrl: () => {}, applyOtaUpdate: () => {},
      };
      window.open = () => null;
    },
  });
  try {
    const doc = b.dom.window.document, win = b.dom.window;
    await until(() => doc.querySelector('#android-apk-banner').hidden === false, 4000);
    doc.querySelector('#android-apk-apply-btn').click();
    const modal = doc.querySelector('#app-update-modal');
    assert.equal(modal.hidden, false, 'the dialog is not hidden');
    assert.equal(modal.classList.contains('show'), true, '.show is what makes a .menu-modal visible and clickable');
    const style = node => win.getComputedStyle(node);
    assert.equal(style(modal).pointerEvents, 'auto', 'the dialog accepts taps');
    assert.notEqual(style(modal).opacity, '0', 'the dialog is not transparent');
    assert.ok(Number(style(modal).zIndex) > Number(style(doc.querySelector('#class-picker')).zIndex),
      'the dialog paints above the Garage screen that carries the badge');
    assert.match(doc.querySelector('#app-update-body').textContent, /1\.2\.2 → 1\.2\.3/);
    doc.querySelector('#app-update-later').click();
    assert.equal(modal.hidden, true, 'a button inside the dialog closes it');
    assert.equal(modal.classList.contains('show'), false, 'and it drops .show so it cannot linger');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('app update notice: a pending web build wins over the APK offer on the Web-OTA badge', async () => {
  // Both offers can be live at once: a downloaded web build AND a newer APK.
  // The handler used to open the APK dialog whenever RELEASE existed, so the
  // tap asked about installing 1.2.3 while the build already on the device
  // stayed unapplied.
  let applied = 0;
  const b = await openMagitech({
    start: false,
    url: 'https://raid.test/?api=https://api.example.test',
    setup: window => {
      window.fetch = url => String(url).includes('/api/raid/android/release')
        ? Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({
          ok: true, version: '1.2.3', update_available: true, installed: '1.2.2',
          filename: 'a.apk', download_url: 'https://example.test/a.apk',
          sums_url: 'https://example.test/s.txt', release_url: 'https://example.test/tag',
        }) })
        : Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) });
      window.RaidAndroid = {
        getOtaStatusJson: () => JSON.stringify({
          ready: true, build: 'd4629ef87bd9ab12', apkUpdate: false, apkVersion: '',
          versionName: '1.2.2', versionCode: 122, flavor: 'store', selfUpdate: false,
        }),
        applyOtaUpdate: () => { applied += 1; }, openExternalUrl: () => {},
      };
      window.open = () => null;
    },
  });
  try {
    const doc = b.dom.window.document;
    await until(() => doc.querySelector('#android-ota-banner').hidden === false, 4000);
    await until(() => doc.querySelector('#android-apk-banner').hidden === false, 4000);
    doc.querySelector('#android-ota-apply-btn').click();
    assert.equal(applied, 1, 'the Web-OTA badge applies the downloaded build');
    assert.equal(doc.querySelector('#app-update-modal').hidden, true, 'and does not open the APK dialog');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('app update notice: the Web-OTA badge still promotes a downloaded build', async () => {
  // Regression: while splitting the two banners the Web-OTA button lost its
  // handler, so a pending build showed up but "Обновить" did nothing.
  let applied = 0;
  const b = await openMagitech({
    start: false,
    url: 'https://raid.test/?api=https://api.example.test',
    setup: window => {
      window.fetch = url => String(url).includes('/api/raid/android/release')
        ? Promise.resolve({ ok: false, status: 503, json: () => Promise.resolve({ ok: false }) })
        : Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) });
      window.RaidAndroid = {
        getOtaStatusJson: () => JSON.stringify({
          versionName: '1.2.2', versionCode: 122, flavor: 'store', selfUpdate: false,
          ready: true, build: 'd4629ef87bd9ab12',
        }),
        applyOtaUpdate: () => { applied += 1; },
      };
    },
  });
  try {
    const doc = b.dom.window.document;
    const ota = doc.querySelector('#android-ota-banner');
    await until(() => ota && ota.hidden === false, 4000);
    ota.querySelector('#android-ota-apply-btn').click();
    assert.equal(applied, 1, 'tapping the Web-OTA badge promotes the downloaded build');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('app update notice: the APK banner is not erased by the Web-OTA state refresh', async () => {
  // Regression: both banners used #android-apk-banner, and applyAndroidOtaState()
  // runs after checkForUpdate() and hides the element when no web bundle is
  // pending — so the APK offer vanished on every launch.
  const b = await openMagitech({
    start: false,
    url: 'https://raid.test/?api=https://api.example.test',
    setup: window => {
      window.fetch = url => String(url).includes('/api/raid/android/release')
        ? Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({
          ok: true, version: '1.2.3', update_available: true, installed: '1.2.2',
          filename: 'raid-1.2.3-direct-release.apk',
          download_url: 'https://example.test/a.apk', sums_url: 'https://example.test/s.txt',
          release_url: 'https://example.test/tag',
        }) })
        : Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) });
      window.RaidAndroid = {
        getOtaStatusJson: () => JSON.stringify({
          versionName: '1.2.2', versionCode: 122, flavor: 'store', selfUpdate: false, ready: false,
        }),
        applyOtaUpdate: () => {},
      };
    },
  });
  try {
    const doc = b.dom.window.document;
    await until(() => doc.querySelector('#android-apk-banner') && doc.querySelector('#android-apk-banner').hidden === false, 4000);
    assert.equal(doc.querySelector('#android-apk-text').textContent, '1.2.3',
      'the APK badge carries the version and lives in its own element');
    assert.equal(doc.querySelector('#android-ota-banner').hidden, true,
      'the Web-OTA badge stays hidden when no web bundle is pending');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('app update notice: the dialog layers above the Garage but below the release notice', async () => {
  // The Garage screen is z-index 90 and the visual-picker panel is 121, while
  // the shared .menu-modal is 70 — so the dialog opened UNDER the screen that
  // carries the badge and the tap looked dead. It must NOT be pushed above
  // everything, though: the release notice at 160 owns its own click guard and
  // the update offer silently swallowed its buttons once.
  const b = await openMagitech({
    start: false,
    url: 'https://raid.test/?api=https://api.example.test',
    setup: window => {
      window.fetch = url => String(url).includes('/api/raid/android/release')
        ? Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({
          ok: true, version: '1.2.3', update_available: true, installed: '1.2.2',
          filename: 'a.apk', download_url: 'https://example.test/a.apk',
          sums_url: 'https://example.test/s.txt', release_url: 'https://example.test/tag',
        }) })
        : Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) });
      window.RaidAndroid = {
        getOtaStatusJson: () => JSON.stringify({ ready: false, build: '', apkUpdate: false, apkVersion: '' }),
        getAppVersion: () => '1.2.2', getFlavor: () => 'store',
        openExternalUrl: () => {},
      };
      window.open = () => null;
    },
  });
  try {
    const doc = b.dom.window.document;
    const win = b.dom.window;
    const z = sel => Number(win.getComputedStyle(doc.querySelector(sel)).zIndex) || 0;
    const zGarage = z('#class-picker'), zModal = z('#app-update-modal');
    const zPicker = z('#picker-visual-panel'), zNotice = z('#updates-modal'), zBanner = z('#android-apk-banner');
    assert.ok(zModal > zGarage, `dialog must outrank the Garage (${zGarage}), got z=${zModal}`);
    assert.ok(zModal > zPicker, `dialog must outrank the visual picker (${zPicker}), got z=${zModal}`);
    assert.ok(zNotice > zModal, `release notice (${zNotice}) must stay above the dialog (${zModal})`);
    assert.ok(zBanner > zPicker, `badge must outrank the picker layer (${zPicker}), got z=${zBanner}`);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('app update notice: inside the app the link goes through openExternalUrl', async () => {
  // The Android WebView has no second window, so window.open() silently did
  // nothing when a 1.2.2 player tapped "Обновить". The app can open a real
  // browser through openExternalUrl(), which exists in that build.
  const bridged = [];
  const openedByJs = [];
  const b = await openMagitech({
    start: false,
    url: 'https://raid.test/?api=https://api.example.test',
    setup: window => {
      window.fetch = url => String(url).includes('/api/raid/android/release')
        ? Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({
          ok: true, version: '1.2.3', update_available: true, installed: '1.2.2',
          filename: 'raid-1.2.3-direct-release.apk',
          download_url: 'https://example.test/raid-1.2.3-direct-release.apk',
          sums_url: 'https://example.test/SHA256SUMS.txt',
          release_url: 'https://example.test/releases/tag/apk-v1.2.3',
        }) })
        : Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) });
      window.RaidAndroid = {
        getOtaStatusJson: () => JSON.stringify({ ready: false, build: '', apkUpdate: false, apkVersion: '' }),
        getAppVersion: () => '1.2.2',
        getFlavor: () => 'store',
        applyOtaUpdate: () => {},
        openExternalUrl: url => { bridged.push(url); },
      };
      window.open = url => { openedByJs.push(url); return null; };
    },
  });
  try {
    const doc = b.dom.window.document;
    await until(() => doc.querySelector('#android-apk-banner').hidden === false, 4000);
    doc.querySelector('#android-apk-apply-btn').click();
    doc.querySelector('#app-update-go').click();
    assert.deepEqual(bridged, ['https://example.test/raid-1.2.3-direct-release.apk'],
      'the app is asked to open the APK file in a real browser');
    assert.deepEqual(openedByJs, [], 'window.open() stays unused inside the app');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('app update notice: 1.2.2 without a version in getOtaStatusJson still gets the offer', async () => {
  // Exactly what the shipped 1.2.2 bridge returns: no versionName, no
  // versionCode, no flavor. Without the getAppVersion() fallback the page sent
  // installed= (empty), the API could not say "newer", and no badge appeared —
  // which is what the player saw for two days.
  const opened = [];
  const b = await openMagitech({
    start: false,
    url: 'https://raid.test/?api=https://api.example.test',
    setup: window => {
      window.fetch = url => String(url).includes('/api/raid/android/release')
        ? Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({
          ok: true, version: '1.2.3', update_available: true, installed: '1.2.2',
          filename: 'raid-1.2.3-direct-release.apk',
          download_url: 'https://example.test/raid-1.2.3-direct-release.apk',
          sums_url: 'https://example.test/SHA256SUMS.txt',
          release_url: 'https://example.test/releases/tag/apk-v1.2.3',
        }) })
        : Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) });
      window.RaidAndroid = {
        getOtaStatusJson: () => JSON.stringify({ ready: false, build: '', apkUpdate: false, apkVersion: '' }),
        getAppVersion: () => '1.2.2',
        getFlavor: () => 'store',
        applyOtaUpdate: () => {},
      };
      window.open = url => { opened.push(url); return null; };
    },
  });
  try {
    const doc = b.dom.window.document;
    await until(() => doc.querySelector('#android-apk-banner').hidden === false, 4000);
    assert.match(doc.querySelector('#android-apk-text').textContent, /1\.2\.3/,
      'the badge appears even though the bridge never reported a version');
    doc.querySelector('#android-apk-apply-btn').click();
    assert.equal(doc.querySelector('#app-update-modal').hidden, false, 'the dialog opens');
    doc.querySelector('#app-update-go').click();
    assert.deepEqual(opened, ['https://example.test/raid-1.2.3-direct-release.apk'],
      'the button opens the APK FILE, not the release page');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('app update notice: a 1.2.2 store build gets the file link, not a page', async () => {
  // 1.2.2's store flavor has an EMPTY installer: it must never be told to
  // "install in place", or the button does nothing at all. The bridge reports
  // canInstallApk only from the release that really has the installer.
  const opened = [];
  let nativeCalls = 0;
  const b = await openMagitech({
    start: false,
    url: 'https://raid.test/?api=https://api.example.test',
    setup: window => {
      window.fetch = url => String(url).includes('/api/raid/android/release')
        ? Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({
          ok: true, version: '1.2.3', update_available: true,
          filename: 'raid-1.2.3-store-release.apk',
          download_url: 'https://example.test/raid-1.2.3-store-release.apk',
          sums_url: 'https://example.test/SHA256SUMS.txt',
          release_url: 'https://example.test/releases/apk-v1.2.3',
        }) })
        : Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) });
      window.RaidAndroid = {
        // Exactly what 1.2.2 store reports: no self-update, no capability flag.
        getOtaStatusJson: () => JSON.stringify({ versionName: '1.2.2', flavor: 'store', selfUpdate: false }),
        prepareApkUpdate: () => { nativeCalls += 1; return true; },
        installApkUpdate: () => { nativeCalls += 1; },
        openApkReleasePage: url => opened.push(url),
      };
      window.open = url => { opened.push(url); return null; };
    },
  });
  try {
    const doc = b.dom.window.document;
    await until(() => !doc.querySelector('#android-apk-banner').hidden, 4000);
    doc.querySelector('#android-apk-apply-btn').click();
    doc.querySelector('#app-update-go').click();
    assert.equal(nativeCalls, 0, 'an app with no installer is never asked to install');
    assert.deepEqual(opened, ['https://example.test/raid-1.2.3-store-release.apk'],
      'it opens the APK file itself; the browser downloads and Android asks to install');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('app update notice: a direct build uses the same in-place install path', async () => {
  const prepared = [];
  let installs = 0;
  const b = await openMagitech({
    start: false,
    url: 'https://raid.test/?api=https://api.example.test',
    setup: window => {
      window.fetch = url => String(url).includes('/api/raid/android/release')
        ? Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({
          ok: true, version: '1.2.3', update_available: true,
          filename: 'raid-1.2.3-direct-release.apk',
          download_url: 'https://example.test/raid-1.2.3-direct-release.apk',
          sums_url: 'https://example.test/SHA256SUMS.txt',
          release_url: 'https://example.test/releases/apk-v1.2.3',
        }) })
        : Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) });
      window.RaidAndroid = {
        getOtaStatusJson: () => JSON.stringify({
          versionName: '1.2.0', flavor: 'direct', selfUpdate: true, canInstallApk: true,
        }),
        prepareApkUpdate: (version, url, filename, sums) => { prepared.push({ version, filename, sums }); return true; },
        installApkUpdate: () => { installs += 1; },
      };
      window.open = () => { throw new Error('a direct build must not open the browser'); };
    },
  });
  try {
    const doc = b.dom.window.document;
    await until(() => !doc.querySelector('#android-apk-banner').hidden, 4000);
    doc.querySelector('#android-apk-apply-btn').click();
    doc.querySelector('#app-update-go').click();
    assert.deepEqual(prepared, [{
      version: '1.2.3',
      filename: 'raid-1.2.3-direct-release.apk',
      sums: 'https://example.test/SHA256SUMS.txt',
    }], 'direct and store share one prepare/install contract');
    assert.equal(installs, 1, 'the native installer runs once');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('app update notice: a current build shows no banner and no dialog', async () => {
  const b = await openMagitech({
    start: false,
    url: 'https://raid.test/?api=https://api.example.test',
    setup: window => {
      window.fetch = url => String(url).includes('/api/raid/android/release')
        ? Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ ok: true, version: '1.2.0', update_available: false }) })
        : Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) });
      window.RaidAndroid = {
        getOtaStatusJson: () => JSON.stringify({
          versionName: '1.2.0', flavor: 'direct', selfUpdate: true, canInstallApk: true,
        }),
      };
    },
  });
  try {
    const doc = b.dom.window.document;
    // Give the check a moment to resolve, then assert nothing appeared.
    await new Promise(resolve => setTimeout(resolve, 500));
    assert.equal(doc.querySelector('#android-apk-banner').hidden, true, 'no banner when already current');
    doc.querySelector('#android-apk-apply-btn').click();
    assert.equal(doc.querySelector('#app-update-modal').hidden, true, 'no dialog without a release');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('Valentine tabs center their labels inside touch-sized buttons', async () => {
  const b = await openMagitech({ start: false });
  try {
    const style = b.dom.window.getComputedStyle(b.dom.window.document.querySelector('.valentine-tab'));
    assert.equal(style.display, 'flex');
    assert.equal(style.alignItems, 'center');
    assert.equal(style.justifyContent, 'center');
    assert.equal(style.minHeight, '44px');
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('dev tools (debug gate): hidden in release, date shift and mech-level seeding work in debug', async () => {
  // 1) Release/browser profile: fieldset exists but stays hidden and inert
  const b1 = await openMagitech({ start: false });
  try {
    const doc = b1.dom.window.document;
    assert.equal(doc.querySelector('#picker-dev-tools').hidden, true, 'dev fieldset hidden without the native debug bridge');
    assert.equal(b1.dom.window.localStorage.getItem('raid:dev:clockOffsetMs'), null, 'no offset without debug');
    assert.deepEqual(b1.errors, []);
  } finally { b1.dom.window.close(); }

  // 2) Debug build: bridge present → fieldset visible, sliders rewire calendar + mech levels.
  // The sliders are custom divs now: a field is disabled via `.is-disabled` /
  // `aria-disabled` and its step/preset buttons are disabled with it. Pack
  // loaders must not chase the real network in jsdom, so fetch is stubbed
  // offline (as in neighbouring tests) and readiness is awaited through the
  // pack-status events instead of sleeping: the drum handler re-checks the
  // Valentine pack in a promise whose refresh would otherwise land after
  // this window closes.
  const packStatuses = [];
  const b2 = await openMagitech({
    start: false,
    setup: window => {
      wardrobeClock(window, '2026-12-15T12:00:00Z');
      window.RaidDebug = { toolsEnabled: () => true };
      window.fetch = () => Promise.reject(new Error('offline'));
      for (const name of ['raid:valentine-pack-status', 'raid:spring-pack-status', 'raid:tree-pack-status']) {
        window.addEventListener(name, () => packStatuses.push(name));
      }
    },
  });
  try {
    const doc = b2.dom.window.document;
    const panel = doc.querySelector('#picker-dev-tools');
    assert.equal(panel.hidden, false, 'dev fieldset visible in debug builds');
    const devField = id => {
      const slider = doc.querySelector(`#${id}`);
      assert.ok(slider, `${id} lives in the debug panel`);
      const wrap = doc.querySelector(`[data-dev-field="${id}"]`);
      return {
        slider,
        disabled: slider.classList.contains('is-disabled') && slider.getAttribute('aria-disabled') === 'true',
        buttonsDisabled: [...(wrap?.querySelectorAll('button') || [])].every(btn => btn.disabled),
      };
    };
    const seasonalFields = ['dev-picnic-sun', 'dev-hangar-picnic-slider', 'dev-hangar-picnic-recipes', 'dev-hangar-picnic-tales',
      'dev-gifts-slider', 'dev-cards-slider', 'dev-spring-slider',
      'dev-tree-ornaments-slider', 'dev-tree-garlands-slider'];
    for (const id of seasonalFields) {
      const field = devField(id);
      assert.equal(field.disabled, true, `${id} is disabled while its pack is not ready`);
      assert.equal(field.buttonsDisabled, true, `${id} steppers are disabled with the field`);
    }
    assert.equal(devField('dev-level-slider').disabled, false, 'mech level slider needs no pack');
    assert.equal(doc.querySelector('#dev-clock-slider'), null, 'clock slider replaced by date drums');
    const yearDrum = doc.querySelector('#dev-drum-year');
    const monthDrum = doc.querySelector('#dev-drum-month');
    assert.ok(yearDrum && monthDrum && doc.querySelector('#dev-drum-day'), 'day/month/year drums are live');
    const settleDrumTo = (drum, value) => {
      const items = [...drum.querySelectorAll('.dev-drum-item')];
      const idx = items.findIndex(item => item.dataset.value === String(value));
      assert.ok(idx >= 0, `drum option ${value} exists`);
      drum.scrollTop = idx * 36;
      drum.dispatchEvent(new b2.dom.window.Event('scrollend'));
    };
    const valentineStatusesBefore = packStatuses.filter(name => name === 'raid:valentine-pack-status').length;
    settleDrumTo(yearDrum, 2027);
    settleDrumTo(monthDrum, 4);
    const storedOffset = Number(b2.dom.window.localStorage.getItem('raid:dev:clockOffsetMs'));
    assert.ok(Number.isFinite(storedOffset) && storedOffset !== 0, 'drum date persists as a clock offset');
    assert.match(doc.querySelector('#dev-clock-value').textContent, /2027/, 'in-game date reflects the drums');
    // The drum handler's pack re-check settles through this event; waiting for
    // the next dispatch proves its promise chain (and slider refresh) is done.
    await until(() => packStatuses.filter(name => name === 'raid:valentine-pack-status').length > valentineStatusesBefore);

    // In the April window: Valentine and the tree are off-season, spring is
    // in-window but its pack never loaded here, so every field stays off and
    // the spring stepper writes nothing. Actual spring seeding against a
    // ready pack is covered by the unit tests (applyDevSpringProgress).
    assert.equal(devField('dev-gifts-slider').disabled, true, 'gifts stay off outside the February window');
    assert.match(doc.querySelector('#dev-gifts-value').textContent, /Вне сезона/, 'gifts report the closed season');
    assert.equal(devField('dev-spring-slider').disabled, true, 'spring waits for its pack');
    assert.match(doc.querySelector('#dev-spring-value').textContent, /Пак не загружен/, 'spring reports the missing pack');
    assert.match(doc.querySelector('#dev-tree-ornaments-value').textContent, /Вне сезона/, 'tree reports the closed season');
    const springKey = magitechKey('raid:spring:v1');
    assert.equal(b2.dom.window.localStorage.getItem(springKey), null, 'no spring progress seeded yet');
    const springPlus = doc.querySelector('[data-dev-field="dev-spring-slider"] [data-dev-step="1"]');
    assert.ok(springPlus, 'spring stepper exists');
    springPlus.click();
    assert.equal(b2.dom.window.localStorage.getItem(springKey), null, 'a disabled spring field writes nothing');
    assert.match(doc.querySelector('#dev-spring-value').textContent, /Пак не загружен/, 'spring label unchanged after the dead click');

    doc.querySelector('#dev-clock-reset').click();
    assert.equal(b2.dom.window.localStorage.getItem('raid:dev:clockOffsetMs'), null, 'reset clears the shift');

    const levelsKey = magitechKey('raid:classLevels');
    const levelWrap = doc.querySelector('[data-dev-field="dev-level-slider"]');
    const levelPlus = levelWrap.querySelector('[data-dev-step="1"]');
    assert.ok(levelPlus && !levelPlus.disabled, 'level stepper is live');
    for (let i = 0; i < 7; i += 1) levelPlus.click();
    const seeded = JSON.parse(b2.dom.window.localStorage.getItem(levelsKey) || '{}');
    assert.equal(seeded.adventurer, 1, 'Adventurer untouched by the general slider');
    for (const id of ['barbarian', 'mage', 'ranger', 'rogue', 'priest', 'paladin', 'raider', 'warrior', 'assassin']) {
      assert.equal(seeded[id], 7, `mech ${id} seeded to level 7`);
    }
    const levelMinus = levelWrap.querySelector('[data-dev-step="-1"]');
    assert.ok(levelMinus && !levelMinus.disabled, 'level stepper goes back down too');
    for (let i = 0; i < 7; i += 1) levelMinus.click();
    const cleared = JSON.parse(b2.dom.window.localStorage.getItem(levelsKey) || '{}');
    assert.equal(cleared.adventurer, 1, 'Adventurer remains unlocked at zero');
    assert.equal(Object.keys(cleared).length, 1, 'zero locks every other mech');

    // Let every pack loader settle before closing, so no refresh lands on a
    // closed window afterwards.
    await until(() => ['raid:valentine-pack-status', 'raid:spring-pack-status', 'raid:tree-pack-status']
      .every(name => packStatuses.includes(name)));
    assert.deepEqual(b2.errors, []);
  } finally { b2.dom.window.close(); }
});

test('Hangar Picnic wardrobe: choose once without a pack, archive all other trails', async () => {
  const key = magitechKey('raid:hangar_picnic:v1');
  const trails = ['trail_picnic_smoke', 'trail_picnic_hangar'];
  const b = await openMagitech({ start: false,
    saved: { [key]: JSON.stringify({ version: 1, years: { 2027: { stage: 'active', claimedTrails: trails } } }),
      [magitechKey('raid:cosmetics:v1')]: JSON.stringify({ version: 1, unlocked: trails, equipped: { trail: trails[1] } }) },
    setup(w) {
      wardrobeClock(w, '2027-07-01T12:00:00Z');
      w.fetch = () => Promise.reject(new Error('offline'));
    },
  });
  try {
    const doc = b.dom.window.document;
    b.raid.openAdventModal('wardrobe');
    assert.equal(b.raid.equipCosmetic('trail', trails[1]), false);
    doc.querySelector('#wardrobe-picnic-souvenir-open').click();
    const choices = doc.querySelectorAll('.hp-souvenir-btn');
    assert.equal(choices.length, 2);
    choices[0].click();
    choices[1].click();
    assert.equal(JSON.parse(b.dom.window.localStorage.getItem(key)).years['2027'].selectedTrailId, trails[0]);
    assert.equal(b.raid.equipCosmetic('trail', trails[0]), true);
    assert.equal(b.raid.equipCosmetic('trail', trails[1]), false);
    b.raid.openAdventModal('wardrobe');
    assert.equal(doc.querySelector('#wardrobe-picnic-souvenir-open'), null);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('Hangar Picnic cloud: two clients exchange collections through profile sync', async () => {
  const id = 88042, key = magitechAccountKey(id, 'raid:hangar_picnic:v1');
  const profile = {};
  const options = { start: false, url: 'https://raid.test/?telegram=1&api=https://cloud.example', setup(w) {
    w.Telegram = { WebApp: { initData: 'user=%7B%22id%22%3A88042%7D&auth_date=1700000000&hash=ok',
      initDataUnsafe: { user: { id, first_name: 'Pilot' } } } };
    w.fetch = async (url, init = {}) => {
      if (!String(url).endsWith('/api/raid/profile/sync')) return { ok: false, status: 404 };
      const { picnic } = JSON.parse(init.body);
      if (picnic) profile.picnic = picnic;
      return { ok: true, status: 200, async json() { return { ok: true, profile }; } };
    };
  } };
  const a = await openMagitech({ ...options, saved: { [key]: JSON.stringify({ version: 1,
    years: { 2027: { stage: 'active', items: ['pic_fire_coal_bucket'], stats: { maxChain: 8 } } } }) } });
  try {
    await a.raid.syncCloudProfileNow();
    await until(() => !!profile.picnic);
  } finally { a.dom.window.close(); }
  const b = await openMagitech(options);
  try {
    await b.raid.syncCloudProfileNow();
    const store = b.dom.window.localStorage;
    await until(() => !!store.getItem(key));
    const bucket = JSON.parse(store.getItem(key)).years['2027'];
    assert.deepEqual(bucket.items, ['pic_fire_coal_bucket']);
    assert.equal(bucket.stats.maxChain, 8);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

function installPicnicPackFixture(w) {
  w.Blob = Blob;
  w.TextDecoder = TextDecoder;
  w.URL.createObjectURL = () => 'blob:picnic';
  Object.defineProperty(w.crypto, 'subtle', { value: require('node:crypto').webcrypto.subtle });
  w.indexedDB = { open() {
    const request = { result: { transaction() {
      const tx = { objectStore: () => ({ get() {
        const read = {};
        queueMicrotask(() => read.onsuccess());
        return read;
      }, put() {}, delete() {} }) };
      queueMicrotask(() => tx.oncomplete?.());
      return tx;
    } } };
    queueMicrotask(() => request.onsuccess());
    return request;
  } };
  w.fetch = async url => {
    const match = String(url).match(/\/hangar_picnic\/v2\/([a-z0-9_]+\.(?:json|webp|opus))$/);
    if (!match) return { ok: false, status: 404 };
    const data = require('node:fs').readFileSync(`${root}/miniapp_preview/content/holidays/hangar_picnic/v2/${match[1]}`);
    return { ok: true, arrayBuffer: async () => Uint8Array.from(data).buffer };
  };
}

test('Hangar Picnic release: automatic May start, June cutoff and next season without Debug', async () => {
  let status;
  const b = await openMagitech({ setup(w) {
    wardrobeClock(w, '2027-04-30T23:59:59Z');
    installPicnicPackFixture(w);
    w.addEventListener('raid:hangar-picnic-pack-status', e => { status = e.detail.state; });
  } });
  try {
    const w = b.dom.window, r = b.raid, doc = w.document;
    await until(() => status === 'ready');
    assert.equal(r.isHangarPicnicEventWindow(), false);
    assert.equal(r.isHangarPicnicEventWindow(Date.UTC(2026, 4, 1)), false);
    const advance = async iso => {
      wardrobeClock(w, iso);
      status = null;
      w.dispatchEvent(new w.Event('online'));
      await until(() => !!status);
    };
    await advance('2027-05-01T00:00:00Z');
    assert.equal(r.isHangarPicnicEventWindow(), true);
    const slot = killFestiveBoss(b);
    assert.equal(r.state.board[slot].picnicLoot.kind, 'artifact');
    assert.equal(r.claimOrnament(slot), true);
    const button = doc.querySelector('#hangar-picnic-garage-button');
    button.click();
    for (let i = 0; i < 6; i++) doc.querySelector('.hp-reply').click();
    doc.querySelector('.hp-artifact-btn').click();
    const scene = doc.querySelector('#garage-hangar-picnic-scene');
    assert.equal(scene.hidden, false);
    r.state.seasonalOrnamentKillsSinceDrop = 8;
    const pending = killFestiveBoss(b);
    assert.ok(r.state.board[pending].picnicLoot);
    await advance('2027-06-30T00:00:00Z');
    assert.equal(r.state.board[pending].type, 'shield');
    assert.equal(r.state.board[pending].picnicLoot, undefined);
    assert.equal(status, 'not_due');
    assert.equal(scene.hidden, true);
    assert.equal(button.hidden, true);
    assert.equal(r.isHangarPicnicEventWindow(), false);
    await advance('2027-07-01T00:00:00Z');
    r.state.seasonalOrnamentKillsSinceDrop = 8;
    assert.equal(r.state.board[killFestiveBoss(b)].fortune, true);
    await advance('2028-05-01T00:00:00Z');
    assert.equal(r.isHangarPicnicEventWindow(), true);
    assert.equal(scene.hidden, true);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('Hangar Picnic debug: local v2 pack, boss drop, garage activation, presets and fortune handoff', async () => {
  let status;
  const b = await openMagitech({ setup(w) {
    wardrobeClock(w, '2027-05-15T12:00:00Z');
    w.HTMLMediaElement.prototype.play = function () { w.playing = this; return Promise.resolve(); };
    w.HTMLMediaElement.prototype.pause = function () { if (w.playing === this) w.playing = null; };
    w.RaidDebug = { toolsEnabled: () => true };
    w.addEventListener('raid:hangar-picnic-pack-status', e => { status = e.detail.state; });
    installPicnicPackFixture(w);
  } });
  try {
    await until(() => !!status);
    assert.equal(status, 'ready');
    const doc = b.dom.window.document, r = b.raid;
    const slot = killFestiveBoss(b);
    assert.equal(r.state.board[slot].picnicLoot.kind, 'artifact');
    assert.equal(r.claimOrnament(slot), true);
    assert.equal(doc.querySelector('#hangar-picnic-final-modal').hidden, true);
    doc.querySelector('#hangar-picnic-garage-button').click();
    const story = doc.querySelector('#hangar-picnic-final-modal');
    story.querySelector('p').click();
    assert.equal(story.hidden, false);
    story.click();
    assert.equal(story.hidden, true);
    doc.querySelector('#hangar-picnic-garage-button').click();
    assert.equal(story.hidden, false);
    doc.dispatchEvent(new b.dom.window.KeyboardEvent('keydown', { key: 'Escape' }));
    assert.equal(story.hidden, true);
    doc.querySelector('#hangar-picnic-garage-button').click();
    for (let i = 0; i < 6; i++) {
      assert.equal(story.querySelector('.hp-artifact-btn'), null);
      story.querySelector('.hp-reply').click();
    }
    assert.equal(doc.querySelector('#garage-hangar-picnic-scene').hidden, true);
    doc.querySelector('.hp-artifact-btn').click();
    assert.equal(doc.querySelector('#garage-hangar-picnic-scene').hidden, false);
    const music = doc.querySelector('#hangar-picnic-music-btn');
    assert.equal(music.hidden, false);
    music.click();
    assert.equal(b.dom.window.playing.loop, true);
    music.click();
    assert.equal(b.dom.window.playing, null);
    music.click();
    const inspectScene = () => {
      doc.querySelector('#hangar-picnic-garage-button').click();
      const ids = selector => Array.from(doc.querySelectorAll(`${selector} [data-picnic-id]`), el => el.dataset.picnicId);
      const shown = ids('.hp-viewer');
      doc.querySelector('#hangar-picnic-tab-items').click();
      const panel = doc.querySelector('#garage-hangar-picnic-banner');
      const rows = [...panel.querySelectorAll('.pot-region')];
      assert.equal(rows.length, 4);
      for (const row of rows) {
        assert.equal(row.querySelectorAll('.pr-tile').length, 5);
        assert.equal(row.querySelector('.pr-count').textContent, shown.length === 1 ? '0/5' : '5/5');
      }
      if (shown.length === 1) {
        assert.equal(panel.querySelector('img, button, .pd-name'), null);
        assert.equal(panel.querySelectorAll('.is-empty').length, 20);
      } else {
        rows[1].querySelectorAll('.pr-tile')[1].click();
        assert.match(panel.querySelector('.pd-name').textContent, /Вентилятор|Fan/i);
        const zoom = panel.querySelector('.spring-pot-zoom');
        assert.equal(zoom.hidden, false);
        assert.ok(zoom.querySelector('.fan-rotor'));
        zoom.click();
        assert.equal(zoom.hidden, true);
      }
      doc.querySelector('#hangar-picnic-tab-quests').click();
      assert.equal(panel.querySelectorAll('.quest-card').length, 6);
      assert.equal(panel.querySelectorAll('.quest-card.is-claimed').length, shown.length === 1 ? 0 : 6);
      assert.match(panel.textContent, /12 плиток или победи 8 особых/);
      doc.querySelector('#hangar-picnic-tab-showcase').click();
      assert.deepEqual(shown, ids('#garage-hangar-picnic-scene'));
      doc.querySelector('#hangar-picnic-close').click();
      return shown;
    };
    assert.deepEqual(inspectScene(), ['stand']);
    const persisted = () => b.dom.window.localStorage.getItem(magitechKey('raid:hangar_picnic:v1'));
    const realSave = persisted();
    assert.ok(realSave);
    doc.querySelector('[data-dev-field="dev-hangar-picnic-slider"] [data-dev-preset="20"]').click();
    doc.querySelector('[data-dev-field="dev-picnic-sun"] [data-dev-preset="6"]').click();
    assert.match(doc.querySelector('#dev-picnic-sun-value').textContent, /100%/);
    assert.equal(persisted(), realSave);
    for (const [key, n] of [['recipes', 31], ['tales', 10]]) {
      const plus = doc.querySelector(`[data-dev-field="dev-hangar-picnic-${key}"] [data-dev-step="1"]`);
      assert.equal(doc.getElementById(`dev-hangar-picnic-${key}`).getAttribute("aria-valuemax"), String(n));
      for (let i = 0; i < n; i++) plus.click();
    }
    const fullScene = inspectScene();
    assert.ok(doc.querySelector('.hp-viewer .sun-motion.sun-animated > .sun-layer'));
    assert.ok(fullScene.includes('sun') && fullScene.includes('fan') && fullScene.length >= 22);
    assert.match(doc.querySelector('.hp-showcase .spring-count').textContent, /20\/20.*41\/41/);
    assert.equal(persisted(), realSave);
    r.state.seasonalOrnamentKillsSinceDrop = 8;
    assert.equal(r.state.board[killFestiveBoss(b)].fortune, true);
    const w = b.dom.window;
    const advance = async iso => {
      wardrobeClock(w, iso);
      status = null;
      w.dispatchEvent(new w.Event('online'));
      await until(() => !!status);
    };
    await advance('2027-06-10T12:00:00Z');
    doc.querySelector('#hangar-picnic-garage-button').click();
    doc.querySelector('.hp-complete-btn').click();
    assert.equal(persisted(), realSave);
    assert.equal(music.hidden, true);
    assert.equal(w.playing, null);
    assert.equal(doc.querySelector('#garage-hangar-picnic-scene').hidden, true);
    await advance('2028-05-15T12:00:00Z');
    r.state.seasonalOrnamentKillsSinceDrop = 8;
    assert.equal(r.state.board[killFestiveBoss(b)].picnicLoot.year, 2028);
    assert.equal(persisted(), realSave);
    assert.deepEqual(b.errors, []);
  } finally { b.dom.window.close(); }
});

test('Hangar Picnic Debug: restart uploads real progress, not the slider preview', async () => {
  const key = magitechAccountKey(88042, 'raid:hangar_picnic:v1');
  const real = JSON.stringify({ version: 1, years: { 2027: { stage: 'active', items: ['pic_fire_coal_bucket'] } } });
  let status, sent;
  const options = { start: false, url: 'https://raid.test/?telegram=1&api=https://cloud.example', setup(w) {
    wardrobeClock(w, '2027-05-15T12:00:00Z');
    w.RaidDebug = { toolsEnabled: () => true };
    w.Telegram = { WebApp: { initData: 'user=%7B%22id%22%3A88042%7D&auth_date=1700000000&hash=ok',
      initDataUnsafe: { user: { id: 88042, first_name: 'Pilot' } } } };
    installPicnicPackFixture(w);
    const pack = w.fetch;
    w.addEventListener('raid:hangar-picnic-pack-status', e => { status = e.detail.state; });
    w.fetch = async (url, init) => {
      if (!String(url).endsWith('/api/raid/profile/sync')) return pack(url);
      sent = JSON.parse(init.body).picnic;
      return { ok: true, status: 200, async json() { return { ok: true, profile: {} }; } };
    };
  } };
  const a = await openMagitech({ ...options, saved: { [key]: real } });
  let saved;
  try {
    await until(() => status === 'ready');
    const w = a.dom.window;
    w.document.querySelector('[data-dev-field="dev-hangar-picnic-slider"] [data-dev-preset="20"]').click();
    w.document.querySelector('#hangar-picnic-garage-button').click();
    assert.match(w.document.querySelector('.hp-showcase .spring-count').textContent, /20\/20/);
    w.document.querySelector('[data-picnic-claim]').click();
    await a.raid.syncCloudProfileNow();
    assert.equal(sent, undefined);
    saved = w.localStorage.getItem(key);
    assert.equal(saved, real);
  } finally { a.dom.window.close(); }
  const b = await openMagitech({ ...options, saved: { [key]: saved } });
  try {
    await b.raid.syncCloudProfileNow();
    await until(() => !!sent);
    assert.deepEqual(sent.years[2027].items, ['pic_fire_coal_bucket']);
  } finally { b.dom.window.close(); }
});
