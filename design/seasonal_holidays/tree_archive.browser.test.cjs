// Focused Garage-only test. The preview has a synthetic February date/profile.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const path = require('node:path');
let chromium;
try { ({ chromium } = require('playwright-core')); } catch (_) {}
const skip = !chromium || !process.env.CHROMIUM_PATH ? 'set up Playwright and CHROMIUM_PATH' : false;

async function freePort() {
  const socket = net.createServer();
  await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve));
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  return port;
}

test('winter trail selection closes at the cutoff and the archive keeps only eligible items', { skip }, async t => {
  const port = await freePort();
  const server = spawn('python3', ['design/seasonal_holidays/preview_game_server.py'], {
    cwd: path.resolve(__dirname, '../..'), env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'],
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
  t.after(() => context.close());
  await context.addInitScript(() => {
    if (localStorage.getItem('winter-test-seeded')) return;
    localStorage.setItem('winter-test-seeded', '1');
    localStorage.setItem('raid:magitech:seasonal', JSON.stringify({
      events: { '2026_new_year': { stage: 'active', firstArtifact: 'fire_orb', items: ['fire_orb', 'earth_owl'],
        surpriseShown: true, starLit: true, pilotHats: ['adventurer'], mechGarlands: ['warrior'] } },
      fortunes: { unopened: 0, openedIds: [5], favorites: [5] },
    }));
    localStorage.setItem('raid:magitech:cosmetics:v1', JSON.stringify({
      unlocked: ['trail_frost_mist', 'trail_stardust', 'frame_bronze_pine'],
      equipped: { trail: 'trail_frost_mist', frame: 'frame_bronze_pine' },
      souvenirs: {},
    }));
  });
  const page = await context.newPage(), errors = [];
  page.setDefaultTimeout(5000);
  page.on('pageerror', e => errors.push(e.message));
  const url = `http://127.0.0.1:${port}/game?preserve=1&api=off&adventBase=off`;
  const beforeCutoff = `${url}&utcMs=1801396800000`;
  const atCutoff = `${url}&utcMs=1801440000000`;
  await page.goto(beforeCutoff);
  await page.evaluate(() => window.RAID.openSeasonalTreeModal('tree'));
  await page.selectOption('#tree-preclose-souvenir-select', 'trail_stardust');
  await page.locator('#tree-preclose-souvenir-confirm').click();
  assert.equal(await page.locator('[data-souvenir-id="trail_stardust"]').count(), 1);
  assert.equal(await page.locator('#tree-preclose-souvenir-select').count(), 0, 'the choice is final once confirmed');
  await page.goto(atCutoff);
  await page.locator('#picker-wardrobe').click();
  await page.locator('#wardrobe-tree-archive').click();
  assert.equal(await page.locator('[data-archive-ornament]').count(), 2);
  assert.equal(
    await page.getByText('⭐ Магитех-звезда').count(), 0,
    'the tree topper is not part of the retained item archive',
  );
  assert.equal(await page.locator('[data-archive-gear="hat:adventurer"]').count(), 1);
  assert.equal(await page.locator('[data-archive-gear="garland:warrior"]').count(), 1);
  assert.equal(await page.locator('#tree-souvenir-select').count(), 0, 'the archive cannot reopen a missed selection deadline');
  assert.equal(await page.locator('[data-souvenir-id="trail_stardust"]').count(), 1);
  assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-raid-tree')), 'off');
  assert.equal(await page.evaluate(() => window.RAID.hasPilotSantaHat('Human')), false);
  assert.equal(await page.evaluate(() => window.RAID.hasMechCardGarland('warrior')), false);
  assert.equal(await page.evaluate(() => window.RAID.readCosmeticsState().equipped.trail), '');
  assert.equal(await page.evaluate(() => window.RAID.equipCosmetic('trail', 'trail_frost_mist')), false);
  await page.locator('#tree-souvenir-wear').click();
  assert.equal(await page.evaluate(() => window.RAID.readCosmeticsState().equipped.trail), 'trail_stardust');
  assert.equal(await page.evaluate(() => window.RAID.equipCosmetic('trail', 'trail_frost_mist')), false);
  assert.deepEqual(await page.evaluate(() => window.RAID.readCosmeticsState().souvenirs), {}, 'Advent souvenir storage stays separate');
  await page.locator('#seasonal-close').click();
  await page.locator('#picker-wardrobe').click();
  await page.locator('.wardrobe-tab').nth(1).click();
  assert.equal(await page.locator('[data-cosmetic-id="trail_frost_mist"]').isDisabled(), true);
  assert.equal(await page.locator('[data-cosmetic-id="trail_stardust"]').isDisabled(), false);
  // Simulate an old build rewriting the seasonal blob without understanding the choice.
  await page.evaluate(() => {
    const key = 'raid:magitech:seasonal', data = JSON.parse(localStorage.getItem(key));
    delete data.events['2026_new_year'].treeSouvenir;
    localStorage.setItem(key, JSON.stringify(data));
  });
  await page.goto(url);
  assert.equal(await page.evaluate(() => window.RAID.readSeasonalState().events['2026_new_year'].treeSouvenir.id), 'trail_stardust');
  await page.locator('#picker-wardrobe').click();
  await page.locator('#wardrobe-tree-archive').click();
  assert.equal(await page.locator('[data-souvenir-id="trail_stardust"]').count(), 1);
  assert.equal(await page.locator('[data-archive-ornament]').count(), 2);
  assert.equal(await page.locator('#tree-archive-fortunes').count(), 1);
  assert.deepEqual(errors, []);
});
