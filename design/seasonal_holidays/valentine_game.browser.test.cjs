// Real built-game preview, using a simulated date/profile and a local pack.
// NODE_PATH=/path/to/node_modules CHROMIUM_PATH=/path/to/chromium \
//   node --test design/seasonal_holidays/valentine_game.browser.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const path = require('node:path');
let chromium;
try { ({ chromium } = require('playwright-core')); } catch (_) {}
const skip = !chromium ? 'install playwright-core to run the browser test' :
  !process.env.CHROMIUM_PATH ? 'set CHROMIUM_PATH to a Chromium executable' : false;

async function freePort() {
  const server = net.createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

test('February game preview: collection, music, offline reload and retained winter fixture', { skip }, async t => {
  const port = await freePort(), root = path.resolve(__dirname, '../..');
  const server = spawn('python3', ['design/seasonal_holidays/preview_game_server.py'], {
    cwd: root, env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => { server.kill('SIGTERM'); });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Preview server did not start')), 5000);
    server.stdout.on('data', data => { if (String(data).includes('listening')) { clearTimeout(timer); resolve(); } });
    server.once('exit', code => { clearTimeout(timer); reject(new Error(`Preview server exited: ${code}`)); });
  });
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox'] });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 393, height: 820 } });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const game = n => `http://127.0.0.1:${port}/game?gifts=${n}&api=off&adventBase=off`;
  await page.goto(game(1));
  await page.locator('#garage-valentine-overlay svg.art').waitFor();
  assert.equal(await page.locator('#garage-valentine-overlay [data-gift-id]').count(), 1);
  assert.equal(await page.locator('#garage-valentine-overlay [tabindex]').count(), 0, 'background is not interactive');
  assert.deepEqual(await page.locator('#garage-valentine-overlay .light-layer').evaluateAll(nodes => nodes.map(n => n.dataset.visible)), ['true', 'false', 'false', 'false', 'false']);
  assert.equal(await page.locator('#garage-valentine-overlay [data-valentine-fixture]').count(), 13);
  assert.equal(await page.locator('#garage-valentine-overlay [data-valentine-fixture][data-lit="true"]').count(), 2);
  assert.match(await page.locator('#garage-valentine-banner').innerText(), /1 \/ 20/);
  assert.ok(await page.locator('#picker-title').isVisible(), 'background does not cover garage controls');
  await page.locator('#gsb-valentine-music-btn').click();
  await page.waitForFunction(() => {
    const audio = document.getElementById('raid-intro-music');
    return window.RAID.getMusicTheme() === 'valentine' && !audio.paused && audio.currentTime > .2;
  });
  const audio = await page.evaluate(() => {
    const a = document.getElementById('raid-intro-music');
    return { src: a.currentSrc, duration: a.duration, error: a.error?.code || null };
  });
  assert.match(audio.src, /^blob:/); assert.ok(audio.duration > 170 && audio.duration < 172); assert.equal(audio.error, null);
  await page.locator('#gsb-open-valentine-btn').click();
  await page.locator('#valentine-scene svg.art').waitFor();
  assert.deepEqual(await page.locator('#valentine-scene [data-gift-id]').evaluateAll(nodes => nodes.map(n => n.dataset.giftId)), ['val_water_shell_box']);
  assert.deepEqual(await page.locator('#valentine-scene .light-layer').evaluateAll(nodes => nodes.map(n => n.dataset.visible)), ['true', 'false', 'false', 'false', 'false']);
  await page.locator('#valentine-scene [data-gift-id="val_water_shell_box"]').click();
  assert.match(await page.locator('#valentine-gift-info').innerText(), /Храм.*Шкатулка/);
  await page.locator('#valentine-tab-lights').click();
  assert.match(await page.locator('.valentine-light-count').innerText(), /1 \/ 8/);
  assert.equal(await page.locator('[data-light-task]').count(), 8);
  assert.equal(await page.locator('[data-light-task][data-lit="true"]').count(), 1);
  assert.match(await page.locator('[data-light-task="right-gallery"]').innerText(), /1 \/ 2/);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#valentine-modal').isVisible(), false);
  await page.locator('.picker-card-btn[data-class-id="adventurer"]').click();
  await page.locator('.mech-go-button').click();
  await page.locator('#region-emblem-launch').click();
  assert.equal(await page.evaluate(() => window.RAID.getMusicTheme()), 'valentine');
  await page.waitForFunction(() => !document.getElementById('raid-intro-music').paused);
  await page.goto(game(8));
  await page.locator('#garage-valentine-overlay svg.art').waitFor();
  assert.deepEqual(await page.locator('#garage-valentine-overlay .light-layer').evaluateAll(nodes => nodes.map(n => n.dataset.visible)), ['true', 'true', 'true', 'true', 'false']);
  await page.locator('#gsb-open-valentine-btn').click();
  await page.locator('#valentine-scene svg.art').waitFor();
  assert.deepEqual(await page.locator('#valentine-scene .light-layer').evaluateAll(nodes => nodes.map(n => n.dataset.visible)), ['true', 'true', 'true', 'true', 'false']);
  assert.equal(await page.locator('#garage-valentine-overlay [data-valentine-fixture][data-lit="true"]').count(), 8);
  await page.locator('#valentine-tab-lights').click();
  assert.match(await page.locator('.valentine-light-count').innerText(), /5 \/ 8/);
  assert.equal(await page.locator('[data-light-task][data-lit="true"]').count(), 5);
  assert.match(await page.locator('[data-light-task="floor"]').innerText(), /8 \/ 16/);
  await page.locator('.valentine-light-disclosure summary').click();
  await page.locator('.valentine-light-overview svg.art').waitFor();
  assert.equal(await page.locator('.valentine-light-overview [data-valentine-fixture][data-lit="true"]').count(), 8);
  await page.route('**/miniapp_preview/content/holidays/valentine/v1/**', route => route.abort());
  await page.goto(game(20));
  await page.locator('#garage-valentine-overlay svg.art').waitFor();
  assert.equal(await page.locator('#garage-valentine-overlay [data-gift-id]').count(), 20, 'verified IndexedDB media works without pack network');
  assert.deepEqual(await page.locator('#garage-valentine-overlay .light-layer').evaluateAll(nodes => nodes.map(n => n.dataset.visible)), ['true', 'true', 'true', 'true', 'true']);
  await page.locator('#gsb-open-valentine-btn').click();
  await page.locator('#valentine-scene svg.art').waitFor();
  assert.equal(await page.locator('#valentine-scene [data-gift-id]').count(), 20);
  assert.equal(await page.locator('#garage-valentine-overlay [data-valentine-fixture][data-lit="true"]').count(), 13);
  assert.equal(await page.locator('#garage-valentine-overlay [data-light-projection="finale"]').count(), 1);
  await page.locator('#valentine-tab-lights').click();
  assert.match(await page.locator('.valentine-light-count').innerText(), /8 \/ 8/);
  await page.locator('.valentine-light-disclosure summary').click();
  await page.locator('.valentine-light-overview svg.art').waitFor();
  const duplicateIds = await page.evaluate(() => {
    const ids = [...document.querySelectorAll('[id]')].map(n => n.id);
    return ids.filter((id, i) => ids.indexOf(id) !== i);
  });
  assert.deepEqual(duplicateIds, []);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await page.locator('#valentine-scene .gift-aura').first().evaluate(n => getComputedStyle(n).animationName), 'none');
  assert.deepEqual(errors, []);
  await context.close();

  const winter = await browser.newContext({ viewport: { width: 393, height: 820 } });
  await winter.addInitScript(() => {
    localStorage.setItem('raid:magitech:seasonal', JSON.stringify({
      events: { '2026_new_year': { stage: 'active', items: ['earth_owl', 'fire_orb'], surpriseShown: true, pilotHats: ['adventurer'], mechGarlands: ['adventurer'] } },
      fortunes: { unopened: 0, openedIds: [], favorites: [] },
    }));
    localStorage.setItem('raid.magitech.musicTheme.v1', 'newyear');
  });
  const old = await winter.newPage();
  await old.goto(game(1));
  await old.locator('#gsb-valentine-music-btn').waitFor();
  const saved = await old.evaluate(() => localStorage.getItem('raid:magitech:seasonal'));
  assert.equal(await old.evaluate(() => document.documentElement.getAttribute('data-raid-tree')), 'off');
  await old.locator('#garage-valentine-overlay svg.art').waitFor();
  assert.equal(await old.locator('#garage-seasonal-banner').isVisible(), false, 'winter scene and controls are gone in the February mock');
  assert.equal(await old.evaluate(() => window.RAID.hasPilotSantaHat('Human')), false);
  assert.equal(await old.evaluate(() => window.RAID.hasMechCardGarland('adventurer')), false);
  assert.equal(await old.evaluate(() => window.RAID.getMusicTheme()), 'default', 'winter bells are not played in the February mock');
  await old.locator('#gsb-valentine-music-btn').click();
  assert.equal(await old.evaluate(() => window.RAID.getMusicTheme()), 'valentine');
  assert.equal(await old.evaluate(() => localStorage.getItem('raid:magitech:seasonal')), saved, 'winter progress is retained');
  await winter.close();
});

test('February unreleased gameplay: first box, Old Man and gifts use the real combat and Garage path', { skip }, async t => {
  const port = await freePort(), root = path.resolve(__dirname, '../..');
  const server = spawn('python3', ['design/seasonal_holidays/preview_game_server.py'], {
    cwd: root, env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => { server.kill('SIGTERM'); });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Preview server did not start')), 5000);
    server.stdout.on('data', data => { if (String(data).includes('listening')) { clearTimeout(timer); resolve(); } });
    server.once('exit', code => { clearTimeout(timer); reject(new Error(`Preview server exited: ${code}`)); });
  });
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox'] });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 393, height: 820 } });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${port}/game?gifts=0&api=off&adventBase=off`);
  await page.waitForFunction(() => window.RAID?.getValentinePackStatus().state === 'ready');
  const initialWinter = await page.evaluate(() => localStorage.getItem('raid:magitech:seasonal'));
  assert.equal(await page.locator('#garage-valentine-banner').isVisible(), false);
  await page.locator('.picker-card-btn[data-class-id="adventurer"]').click();
  await page.locator('.mech-go-button').click();
  await page.locator('.region-quadrant[data-raid-region="fire"]').click();
  await page.locator('#region-emblem-launch').click();
  const dropped = await page.evaluate(() => {
    const r = window.RAID, s = r.state, slot = 7;
    const skull = r.makeSkull(false, true, 2); skull.hp = 1; skull.def = 0;
    s.board[slot] = { type: 'skull', skull };
    r.hitSkullAt(slot, 1); r.renderBoard();
    return { cell: s.board[slot], turn: s.turn, progress: JSON.parse(localStorage.getItem('raid:magitech:valentine:v1')) };
  });
  assert.deepEqual(dropped.cell.valentineLoot, { kind: 'gift', id: 'val_water_shell_box', year: 2027 });
  assert.equal(dropped.progress.years['2027'].collected.length, 0, 'spawn alone does not collect the box');
  assert.match(await page.locator('.cell[data-idx="7"]').getAttribute('aria-label'), /Шкатулка/);
  const claimed = await page.evaluate(() => ({ ok: window.RAID.claimOrnament(7), turn: window.RAID.state.turn }));
  assert.equal(claimed.ok, true);
  assert.equal(claimed.turn, dropped.turn, 'pickup does not give enemies a turn');
  const artifact = await page.evaluate(() => JSON.parse(localStorage.getItem('raid:magitech:valentine:v1')).years['2027']);
  assert.equal(artifact.stage, 'artifact_found');
  assert.equal(artifact.collected.length, 0);
  await page.evaluate(() => window.RAID.showClassPicker());
  await page.locator('#gsb-ask-valentine-ded-btn').click();
  assert.match(await page.locator('#valentine-story').innerText(), /Не думаю, что монстры там концерты устраивают/);
  await page.locator('#valentine-story-confirm').click();
  const pending = await page.evaluate(() => JSON.parse(localStorage.getItem('raid:magitech:valentine:v1')).years['2027']);
  assert.equal(pending.stage, 'surprise_pending');
  assert.deepEqual(pending.collected, ['val_water_shell_box']);
  assert.equal(await page.locator('#garage-valentine-overlay').isVisible(), false, 'the display waits for the next visit');
  await page.locator('#picker-resume').click();
  await page.evaluate(() => window.RAID.showClassPicker());
  await page.locator('#valentine-story-confirm').waitFor();
  assert.match(await page.locator('#valentine-story').innerText(), /Монстры в Портале взорвали почтовую машину/);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('raid:magitech:valentine:v1')).years['2027'].stage), 'active');
  await page.locator('#valentine-story-confirm').click();
  await page.locator('#valentine-scene svg.art').waitFor();
  assert.equal(await page.locator('#valentine-scene [data-gift-id]').count(), 1);
  await page.keyboard.press('Escape');
  await page.locator('#picker-resume').click();
  const gift = await page.evaluate(() => {
    const r = window.RAID, s = r.state, slot = 8;
    const boss = r.makeSkull(true, true, 2); boss.hp = 1; boss.def = 0;
    s.board[slot] = { type: 'skull', skull: boss }; r.hitSkullAt(slot, 1);
    return s.board[slot];
  });
  assert.match(gift.valentineLoot.id, /^val_fire_/, 'the first box can be found in Forge and later gifts follow the region');
  assert.equal(await page.evaluate(() => window.RAID.claimOrnament(8)), true);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('raid:magitech:valentine:v1')).years['2027'].collected.length), 2);
  assert.equal(await page.evaluate(() => localStorage.getItem('raid:magitech:seasonal')), initialWinter, 'New Year progress is not rewritten');
  assert.deepEqual(errors, []);
  await context.close();
});

test('February unreleased cards: 20 gifts unlock monster Valentines, safe pickup, resume and pilot viewer', { skip }, async t => {
  const port = await freePort(), root = path.resolve(__dirname, '../..');
  const server = spawn('python3', ['design/seasonal_holidays/preview_game_server.py'], {
    cwd: root, env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => { server.kill('SIGTERM'); });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Preview server did not start')), 5000);
    server.stdout.on('data', data => { if (String(data).includes('listening')) { clearTimeout(timer); resolve(); } });
    server.once('exit', code => { clearTimeout(timer); reject(new Error(`Preview server exited: ${code}`)); });
  });
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox'] });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 393, height: 820 } });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const url = `http://127.0.0.1:${port}/game?gifts=19&api=off&adventBase=off`;
  await page.goto(url);
  await page.waitForFunction(() => window.RAID?.getValentinePackStatus().state === 'ready');
  await page.locator('#gsb-open-valentine-btn').click();
  await page.locator('#valentine-scene svg.art').waitFor();
  assert.equal(await page.locator('#valentine-cards').isVisible(), false, 'cards are not a second stage before 20/20');
  await page.keyboard.press('Escape');
  await page.locator('.picker-card-btn[data-class-id="adventurer"]').click();
  await page.locator('.mech-go-button').click();
  await page.locator('#region-emblem-launch').click();
  const finalGift = await page.evaluate(() => {
    const r = window.RAID, s = r.state, slot = 7;
    // Isolate the loot path: boss rewards must not randomly open a level/shop
    // modal while this fixture is trying to tap the new tile.
    s.hero.xp = 0; s.hero.gold = 0; s.upgradeBar = 0;
    s.seasonalOrnamentsDroppedThisRun = 0; s.seasonalOrnamentKillsSinceDrop = 8;
    const boss = r.makeSkull(true, true, 2); boss.hp = 1; boss.def = 0;
    s.board[slot] = { type: 'skull', skull: boss }; r.hitSkullAt(slot, 1); r.renderBoard();
    return s.board[slot].valentineLoot;
  });
  assert.equal(finalGift.kind, 'gift', 'the twentieth gift is still a gift');
  assert.equal(await page.evaluate(() => window.RAID.claimOrnament(7)), true);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('raid:magitech:valentine:v1')).years['2027'].collected.length), 20);
  const firstCard = await page.evaluate(() => {
    const r = window.RAID, s = r.state, slot = 8;
    s.hero.xp = 0; s.hero.gold = 0; s.upgradeBar = 0;
    s.seasonalOrnamentKillsSinceDrop = 8;
    const boss = r.makeSkull(true, true, 2); boss.hp = 1; boss.def = 0;
    s.board[slot] = { type: 'skull', skull: boss }; r.hitSkullAt(slot, 1); r.renderBoard();
    return { loot: s.board[slot].valentineLoot, turn: s.turn, saved: r.saveRun(),
      owned: JSON.parse(localStorage.getItem('raid:magitech:valentine:v1')).years['2027'].cards || [] };
  });
  assert.equal(firstCard.loot.kind, 'card');
  assert.ok(['val_card_19', 'val_card_20', 'val_card_24', 'val_card_25'].includes(firstCard.loot.id), 'only Old Man is unlocked');
  assert.equal(firstCard.saved, true); assert.deepEqual(firstCard.owned, [], 'spawn is not an award');
  assert.match(await page.locator('.cell[data-idx="8"]').getAttribute('aria-label'), /Валентинка для Деда/);
  assert.match(await page.locator('#seasonal-combat-toast').innerText(), /валентинка для Деда/i);
  assert.match(await page.locator('.cell[data-idx="8"] img.ornament-art').getAttribute('src'), /^blob:/, 'the common envelope art is used');
  const restored = await page.evaluate(() => {
    const r = window.RAID, ok = r.resumeSavedRun('classic');
    return { ok, loot: r.state.board.find(c => c?.valentineLoot?.kind === 'card')?.valentineLoot };
  });
  assert.equal(restored.ok, true); assert.deepEqual(restored.loot, firstCard.loot, 'unpicked envelope survives save/resume');
  const picked = await page.evaluate(() => {
    const r = window.RAID, slot = r.state.board.findIndex(c => c?.valentineLoot?.kind === 'card');
    return { ok: r.claimOrnament(slot), turn: r.state.turn,
      cards: JSON.parse(localStorage.getItem('raid:magitech:valentine:v1')).years['2027'].cards };
  });
  assert.equal(picked.ok, true); assert.equal(picked.turn, firstCard.turn);
  assert.deepEqual(picked.cards, [firstCard.loot.id]);
  const foundCard = require('./post_collection/valentine_cards.json').cards.find(card => card.id === firstCard.loot.id);
  const notice = page.locator('#flash');
  assert.ok((await notice.textContent()).includes(foundCard.text_ru), 'the pickup includes the entire letter');
  assert.equal(await notice.evaluate(node => getComputedStyle(node).whiteSpace), 'normal', 'the full letter wraps rather than being ellipsized');
  assert.equal(await notice.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true, 'the message fits the mobile notification');
  await page.waitForTimeout(1800);
  assert.equal(await notice.evaluate(node => node.classList.contains('show')), true, 'a long message remains readable beyond the normal short flash');
  // Restart before ever entering the Garage: a collected card is durable, not
  // just an in-memory pending notification. The cached pack loads offline.
  await page.goto(`${url}&preserve=1`);
  await page.waitForFunction(() => window.RAID?.getValentinePackStatus().state === 'ready');
  await page.waitForFunction(() => document.querySelector('#garage-comms-speaker')?.textContent.includes('→ Дед'));
  assert.ok((await page.locator('#garage-comms-text').innerText()).length > 20, 'the found monster message reaches Garage comms after restart');
  assert.ok(await page.evaluate(id => JSON.parse(localStorage.getItem('raid:magitech:valentine:v1')).years['2027'].shownCards.includes(id), firstCard.loot.id));
  await page.locator('#gsb-open-valentine-btn').click();
  await page.locator('#valentine-cards').waitFor();
  assert.equal(await page.locator('[data-valentine-pilot="adventurer"]').isEnabled(), true);
  assert.equal(await page.locator(`[data-valentine-card="${firstCard.loot.id}"]`).count(), 1);
  await page.keyboard.press('Escape');

  // Keep all four Old Man cards, and three of four Survivalist cards, so the
  // only eligible new message is the user's exact Alpha line. Other pilots
  // remain locked and must not enter the pool.
  await page.evaluate(() => {
    const key = 'raid:magitech:valentine:v1', progress = JSON.parse(localStorage.getItem(key));
    progress.years['2027'].cards = ['val_card_19', 'val_card_20', 'val_card_24', 'val_card_25', 'val_card_07', 'val_card_08', 'val_card_28'];
    progress.years['2027'].shownCards = [...progress.years['2027'].cards];
    localStorage.setItem(key, JSON.stringify(progress));
    window.RAID.unlockClass('priest');
  });
  await page.locator('#picker-resume').click();
  const alphaDrop = await page.evaluate(() => {
    const r = window.RAID, s = r.state;
    s.seasonalOrnamentsDroppedThisRun = 0; s.seasonalOrnamentKillsSinceDrop = 8;
    const kill = slot => {
      s.hero.xp = 0; s.hero.gold = 0; s.upgradeBar = 0;
      const boss = r.makeSkull(true, true, 2); boss.hp = 1; boss.def = 0;
      s.board[slot] = { type: 'skull', skull: boss }; r.hitSkullAt(slot, 1);
      return s.board[slot]?.valentineLoot || null;
    };
    const first = kill(14);
    s.seasonalOrnamentKillsSinceDrop = 8;
    const second = kill(15);
    return { first, second, turn: s.turn };
  });
  assert.deepEqual(alphaDrop.first, { kind: 'card', id: 'val_card_29', year: 2027 });
  assert.equal(alphaDrop.second, null, 'a pending envelope cannot drop twice');
  const alphaPicked = await page.evaluate(() => {
    const r = window.RAID, s = r.state;
    const before = { cell: s.board[14], pendingModal: s.pendingModal, rewardMenus: s.rewardMenus,
      over: s.over, resolving: s.resolving, pickerOpen: !!document.querySelector('#class-picker.show') };
    return { ok: r.claimOrnament(14), turn: s.turn, before };
  });
  assert.equal(alphaPicked.ok, true, JSON.stringify(alphaPicked.before)); assert.equal(alphaPicked.turn, alphaDrop.turn);
  await page.evaluate(() => window.RAID.showClassPicker());
  assert.equal(await page.locator('#garage-comms-speaker').textContent(), 'Альфа → Выживальщик');
  assert.equal(await page.locator('#garage-comms-text').innerText(), 'Приходи на свидание! Один приходи, мы тоже одни придём. Оружие не бери, у нас своё есть');
  await page.locator('#gsb-open-valentine-btn').click();
  await page.locator('#valentine-cards').waitFor();
  await page.locator('[data-valentine-pilot="priest"]').click();
  assert.equal(await page.locator('.valentine-message').count(), 4);
  assert.equal(await page.locator('.valentine-message strong').filter({ hasText: 'Ассасин' }).count(), 2, 'two different messages from one monster remain readable');
  assert.equal(await page.locator('[data-valentine-card="val_card_29"] p').innerText(), 'Приходи на свидание! Один приходи, мы тоже одни придём. Оружие не бери, у нас своё есть');
  const portrait = await page.locator('[data-valentine-pilot="priest"] img').getAttribute('src');
  assert.match(portrait, /_portrait\.webp$/); assert.doesNotMatch(portrait, /festive/);
  await page.keyboard.press('Escape');
  await page.goto(`${url}&preserve=1`);
  await page.waitForFunction(() => window.RAID?.getValentinePackStatus().state === 'ready');
  await page.locator('#gsb-open-valentine-btn').click();
  await page.locator('#valentine-cards').waitFor();
  await page.locator('[data-valentine-pilot="priest"]').click();
  assert.equal(await page.locator('[data-valentine-card="val_card_29"]').count(), 1, 'the letter survives a page reload');
  assert.deepEqual(errors, []);
  await context.close();
});

test('February Garage radio: hidden, covered and scrolled-off messages stay queued until actually visible', { skip }, async t => {
  const port = await freePort(), root = path.resolve(__dirname, '../..');
  const server = spawn('python3', ['design/seasonal_holidays/preview_game_server.py'], {
    cwd: root, env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => server.kill('SIGTERM'));
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Preview server did not start')), 5000);
    server.stdout.on('data', data => { if (String(data).includes('listening')) { clearTimeout(timer); resolve(); } });
    server.once('exit', code => { clearTimeout(timer); reject(new Error(`Preview server exited: ${code}`)); });
  });
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox'] });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 393, height: 720 } }), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${port}/game?gifts=20&api=off&adventBase=off`);
  await page.waitForFunction(() => window.RAID?.getValentinePackStatus().state === 'ready');
  await page.locator('#gsb-open-valentine-btn').click();
  await page.locator('#valentine-scene svg.art').waitFor();
  const addCard = id => page.evaluate(id => {
    const key = 'raid:magitech:valentine:v1', data = JSON.parse(localStorage.getItem(key));
    data.years['2027'].cards = [...(data.years['2027'].cards || []), id];
    localStorage.setItem(key, JSON.stringify(data));
    window.RAID.cycleGarageComms();
  }, id);
  const shown = () => page.evaluate(() => JSON.parse(localStorage.getItem('raid:magitech:valentine:v1')).years['2027'].shownCards || []);
  await addCard('val_card_19');
  assert.deepEqual(await shown(), [], 'a modal covers the Garage radio');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => (JSON.parse(localStorage.getItem('raid:magitech:valentine:v1')).years['2027'].shownCards || []).includes('val_card_19'));
  assert.match(await page.locator('#garage-comms-speaker').innerText(), /→ Дед/i);
  await page.evaluate(() => {
    window.__testHidden = true;
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => window.__testHidden ? 'hidden' : 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await addCard('val_card_20');
  assert.deepEqual(await shown(), ['val_card_19'], 'a hidden tab cannot consume the next letter');
  await page.evaluate(() => { window.__testHidden = false; document.dispatchEvent(new Event('visibilitychange')); });
  await page.waitForFunction(() => (JSON.parse(localStorage.getItem('raid:magitech:valentine:v1')).years['2027'].shownCards || []).includes('val_card_20'));
  // Simulate the radio being offscreen, then returning into view. The normal
  // 393px Garage currently fits the viewport and has no scrollable overflow.
  const bottom = await page.evaluate(() => {
    window.RAID.cycleGarageComms();
    const bar = document.getElementById('garage-comms-bar'); bar.style.transform = 'translateY(-1000px)';
    return bar.getBoundingClientRect().bottom;
  });
  assert.ok(bottom <= 0, 'radio is outside the viewport');
  await addCard('val_card_24');
  assert.deepEqual(await shown(), ['val_card_19', 'val_card_20']);
  await page.evaluate(() => {
    document.getElementById('garage-comms-bar').style.transform = '';
    document.getElementById('picker-card').dispatchEvent(new Event('scroll'));
  });
  await page.waitForFunction(() => (JSON.parse(localStorage.getItem('raid:magitech:valentine:v1')).years['2027'].shownCards || []).includes('val_card_24'));
  // A hidden ancestor produces a zero rect in real browsers too. Also check an
  // unrelated overlay, not just the known Garage/event modal classes.
  await page.evaluate(() => { window.RAID.cycleGarageComms(); document.getElementById('class-picker-main').style.display = 'none'; });
  await addCard('val_card_25');
  assert.deepEqual(await shown(), ['val_card_19', 'val_card_20', 'val_card_24'], 'a hidden ancestor cannot consume a letter');
  await page.evaluate(() => {
    document.getElementById('class-picker-main').style.display = '';
    const cover = document.createElement('div'); cover.id = 'test-cover';
    cover.style.cssText = 'position:fixed;inset:0;z-index:999999;background:#000';
    document.body.appendChild(cover); window.RAID.cycleGarageComms();
  });
  assert.deepEqual(await shown(), ['val_card_19', 'val_card_20', 'val_card_24'], 'a covering element cannot consume a letter');
  await page.evaluate(() => { document.getElementById('test-cover').remove(); window.RAID.cycleGarageComms(); });
  await page.waitForFunction(() => (JSON.parse(localStorage.getItem('raid:magitech:valentine:v1')).years['2027'].shownCards || []).includes('val_card_25'));
  assert.deepEqual(errors, []);
});

test('February Garage: switching Android accounts closes the display and cannot carry a different profile’s message or music', { skip }, async t => {
  const port = await freePort(), root = path.resolve(__dirname, '../..');
  const server = spawn('python3', ['design/seasonal_holidays/preview_game_server.py'], {
    cwd: root, env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => server.kill('SIGTERM'));
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Preview server did not start')), 5000);
    server.stdout.on('data', data => { if (String(data).includes('listening')) { clearTimeout(timer); resolve(); } });
    server.once('exit', code => { clearTimeout(timer); reject(new Error(`Preview server exited: ${code}`)); });
  });
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox'] });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 393, height: 820 } }), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const approvedGifts = require('./gift_catalog.json').regions.flatMap(region => region.gifts.map(gift => gift.id));
  await page.addInitScript(ids => {
    let token = 'raid_app_account_token_1234567890abcdef';
    let user = JSON.stringify({ tg_id: 777, display_name: 'Пилот', username: '' });
    window.RaidAndroid = { getAuthToken: () => token, getUserJson: () => user,
      clearAuthSession: () => { token = ''; user = ''; }, getOtaStatusJson: () => '' };
    localStorage.setItem('raid:magitech:tg:777:updatesSeenRelease', '138');
    localStorage.setItem('raid:magitech:tg:777:storyIntroSeen', '1');
    localStorage.setItem('raid:magitech:tg:777:valentine:v1', JSON.stringify({ version: 1, years: { 2027: {
      stage: 'active', collected: ids, cards: ['val_card_19'], shownCards: [],
    } } }));
  }, approvedGifts);
  await page.goto(`http://127.0.0.1:${port}/game?gifts=1&android=1&api=off&adventBase=off`);
  await page.waitForFunction(() => window.RAID?.getValentinePackStatus().state === 'ready');
  await page.waitForFunction(() => document.getElementById('garage-comms-speaker')?.textContent.includes('→ Дед'));
  await page.locator('#gsb-valentine-music-btn').click();
  assert.equal(await page.evaluate(() => window.RAID.getMusicTheme()), 'valentine');
  await page.locator('#gsb-open-valentine-btn').click();
  await page.locator('#valentine-scene svg.art').waitFor();
  assert.equal(await page.locator('#valentine-modal').isVisible(), true);
  await page.evaluate(() => window.RAID.logoutAndroidTelegram());
  assert.equal(await page.locator('#valentine-modal').isVisible(), false);
  await page.waitForFunction(() => document.querySelector('#garage-valentine-banner')?.textContent.includes('1 / 20'));
  assert.doesNotMatch(await page.locator('#garage-comms-speaker').innerText(), /→ Дед/i);
  assert.equal(await page.evaluate(() => window.RAID.getMusicTheme()), 'default');
  assert.deepEqual(errors, []);
});

test('February mobile preview: sample controls show all approved letters without changing a real profile', { skip }, async t => {
  const port = await freePort(), root = path.resolve(__dirname, '../..');
  const server = spawn('python3', ['design/seasonal_holidays/preview_game_server.py'], {
    cwd: root, env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => server.kill('SIGTERM'));
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Preview server did not start')), 5000);
    server.stdout.on('data', data => { if (String(data).includes('listening')) { clearTimeout(timer); resolve(); } });
    server.once('exit', code => { clearTimeout(timer); reject(new Error(`Preview server exited: ${code}`)); });
  });
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox'] });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 393, height: 820 } }), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.locator('button[data-cards="all"]').click();
  const game = page.frameLocator('#game');
  await game.locator('#garage-valentine-overlay svg.art').waitFor();
  await game.locator('#gsb-open-valentine-btn').click();
  await game.locator('#valentine-cards').waitFor();
  assert.equal(await game.locator('[data-valentine-pilot]').count(), 10);
  assert.match(await game.locator('.valentine-cards-count').innerText(), /29\s*\/\s*29/);
  await game.locator('[data-valentine-pilot="priest"]').click();
  assert.equal(await game.locator('[data-valentine-card="val_card_29"] p').innerText(), 'Приходи на свидание! Один приходи, мы тоже одни придём. Оружие не бери, у нас своё есть');
  const icons = await game.locator('.valentine-message strong').allTextContents();
  assert.ok(icons.length && icons.every(text => text.startsWith('✉️ ')), 'the agreed shared envelope is used');
  await page.locator('button[data-count="0"]').click();
  await page.waitForFunction(() => localStorage.getItem('raid:magitech:classLevels') === '{"adventurer":1}');
  await game.locator('.picker-card-btn[data-class-id="adventurer"]').waitFor();
  assert.deepEqual(await game.locator('body').evaluate(() => JSON.parse(localStorage.getItem('raid:magitech:classLevels'))), { adventurer: 1 },
    'the all-letters fixture cannot keep every pilot unlocked when switching to the beginning');
  assert.deepEqual(errors, []);
});

test('February calendar in the built game: prefetch, event boundaries and the winter mock', { skip }, async t => {
  const port = await freePort(), root = path.resolve(__dirname, '../..');
  const server = spawn('python3', ['design/seasonal_holidays/preview_game_server.py'], {
    cwd: root, env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => server.kill('SIGTERM'));
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Preview server did not start')), 5000);
    server.stdout.on('data', data => { if (String(data).includes('listening')) { clearTimeout(timer); resolve(); } });
    server.once('exit', code => { clearTimeout(timer); reject(new Error(`Preview server exited: ${code}`)); });
  });
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox'] });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 393, height: 820 } });
  await context.addInitScript(() => {
    if (!localStorage.getItem('raid:magitech:seasonal')) localStorage.setItem('raid:magitech:seasonal', JSON.stringify({
      events: { '2026_new_year': { stage: 'active', items: ['earth_owl', 'fire_orb'], surpriseShown: true,
        pilotHats: ['adventurer'], mechGarlands: ['adventurer'] } },
      fortunes: { unopened: 0, openedIds: [], favorites: [] },
    }));
  });
  const page = await context.newPage(), requests = [], errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', req => { if (req.url().includes('/content/holidays/valentine/v1/')) requests.push(req.url()); });
  const samples = [
    ['2027-01-31T23:59:00Z', 'not_due', false, false],
    ['2027-02-01T00:00:00Z', 'ready', false, true],
    ['2027-02-06T23:59:00Z', 'ready', false, true],
    ['2027-02-07T00:00:00Z', 'ready', true, true],
    ['2027-02-14T00:00:00Z', 'ready', true, true],
    ['2027-02-20T23:59:00Z', 'ready', true, true],
    ['2027-02-21T00:00:00Z', 'not_due', false, true],
    ['2027-03-01T00:00:00Z', 'not_due', false, true],
  ];
  let winterSaved;
  for (const [iso, state, showEvent, hideWinter] of samples) {
    const before = requests.length;
    await page.goto(`http://127.0.0.1:${port}/game?gifts=1&api=off&adventBase=off&utcMs=${Date.parse(iso)}`);
    await page.waitForFunction(expected => window.RAID?.getValentinePackStatus().state === expected, state);
    if (!winterSaved) winterSaved = await page.evaluate(() => localStorage.getItem('raid:magitech:seasonal'));
    assert.equal(await page.locator('#garage-valentine-banner').isVisible(), showEvent, iso);
    if (state === 'not_due') assert.equal(requests.length, before, `no pack request at ${iso}`);
    if (iso === '2027-02-01T00:00:00Z') assert.ok(requests.length > before, 'prefetch starts on February 1');
    if (hideWinter) {
      assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-raid-tree')), 'off', `winter stays hidden at ${iso}`);
      assert.equal(await page.evaluate(() => window.RAID.hasPilotSantaHat('Human')), false, `winter hat stays hidden at ${iso}`);
    }
    assert.equal(await page.evaluate(() => localStorage.getItem('raid:magitech:seasonal')), winterSaved, 'winter progress is not destroyed');
  }
  assert.deepEqual(errors, []);
});
