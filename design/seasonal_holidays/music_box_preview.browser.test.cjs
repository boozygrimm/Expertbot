// Optional real-browser check; no Playwright dependency is shipped with RAID.
// NODE_PATH=/path/to/node_modules CHROMIUM_PATH=/path/to/chromium \
//   node --test design/seasonal_holidays/music_box_preview.browser.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
let chromium;
try { chromium = require('playwright-core').chromium; }
catch (error) { if (error.code !== 'MODULE_NOT_FOUND') throw error; }
const skip = !chromium ? 'install playwright-core to run the optional browser check' :
  !process.env.CHROMIUM_PATH ? 'set CHROMIUM_PATH to a Chromium executable' : false;

const root = path.resolve(__dirname, '../..');
const pagePath = '/design/seasonal_holidays/valentine_music_box_preview.html';
const audioPath = '/miniapp_preview/assets/valentinemusicbox.opus';
const files = new Map([
  [pagePath, 'text/html; charset=utf-8'],
  ['/design/seasonal_holidays/valentine_music_button_preview.png', 'image/png'],
  ['/design/seasonal_holidays/samples/val_water_shell_box.webp', 'image/webp'],
  [audioPath, 'audio/ogg'],
]);

async function servePreview() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (!files.has(url.pathname)) { res.writeHead(404).end(); return; }
    const file = path.join(root, url.pathname), size = fs.statSync(file).size;
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
    const start = range ? Number(range[1]) : 0;
    const end = range && range[2] ? Math.min(size - 1, Number(range[2])) : size - 1;
    if (start > end || start >= size) { res.writeHead(416).end(); return; }
    const headers = { 'Content-Type': files.get(url.pathname), 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes' };
    if (range) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
    res.writeHead(range ? 206 : 200, headers);
    if (req.method === 'HEAD') res.end();
    else fs.createReadStream(file, { start, end }).pipe(res);
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

test('February mock: shell plays the supplied Opus only on gesture, then stops, including on background', { timeout: 60000, skip }, async () => {
  const server = await servePreview();
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true,
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--mute-audio'] });
    const context = await browser.newContext({ viewport: { width: 393, height: 820 }, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    const errors = [], failures = [], audioRequests = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => { if (new URL(request.url()).pathname === audioPath) audioRequests.push(request.url()); });
    page.on('response', response => { if (response.status() >= 400 && !response.url().endsWith('/favicon.ico')) failures.push(response.status()); });
    await page.goto(`http://127.0.0.1:${server.address().port}${pagePath}`, { waitUntil: 'load' });
    assert.match(await page.locator('.intro').textContent(), /название ивента ещё не выбрано.*подпись на плашке временная/i);
    assert.equal(audioRequests.length, 0, 'preload=none does not start the supplied track before a gesture');
    assert.equal(await page.locator('#music').evaluate(audio => audio.paused && audio.loop), true);
    assert.equal(await page.locator('#music-button').getAttribute('aria-pressed'), 'false');
    assert.equal(await page.locator('#music-button img').evaluate(img => img.complete && img.naturalWidth), 192);
    for (const width of [320, 393, 768, 1280]) {
      await page.setViewportSize({ width, height: 820 });
      const metrics = await page.evaluate(() => {
        const image = document.querySelector('.garage-image').getBoundingClientRect();
        const button = document.querySelector('#music-button').getBoundingClientRect();
        return { client: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth,
          width: button.width, height: button.height, inside: button.left >= image.left && button.right <= image.right };
      });
      assert.equal(metrics.client, metrics.scroll, `${width}: no horizontal overflow`);
      assert(metrics.width >= 44 && metrics.height >= 44 && metrics.inside, `${width}: ${JSON.stringify(metrics)}`);
    }
    await page.setViewportSize({ width: 393, height: 820 });
    const button = page.locator('#music-button');
    await button.tap();
    await page.waitForFunction(() => {
      const audio = document.querySelector('#music');
      return !audio.paused && audio.currentTime > .25;
    }, null, { timeout: 20000 });
    assert(audioRequests.length >= 1, 'the supplied asset is requested only after interaction');
    assert.equal(await button.getAttribute('aria-pressed'), 'true');
    assert.match(await page.locator('#music-status').innerText(), /звучит/);
    const playing = await page.locator('#music').evaluate(audio => ({ duration: audio.duration, source: audio.currentSrc }));
    assert(playing.duration > 170 && playing.duration < 171, 'the Opus file was decoded with its expected duration');
    assert.match(playing.source, /valentinemusicbox\.opus$/);
    await button.tap();
    assert.equal(await button.getAttribute('aria-pressed'), 'false');
    assert.equal(await page.locator('#music').evaluate(audio => audio.paused), true);
    await button.tap();
    await page.waitForFunction(() => !document.querySelector('#music').paused &&
      document.querySelector('#music-button').getAttribute('aria-pressed') === 'true', null, { timeout: 10000 });
    assert.equal(await button.getAttribute('aria-pressed'), 'true');
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { value: true, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    assert.equal(await page.locator('#music').evaluate(audio => audio.paused), true);
    assert.equal(await button.getAttribute('aria-pressed'), 'false');
    assert.deepEqual(errors, []); assert.deepEqual(failures, []);
    await context.close();

    const keyboard = await browser.newPage({ viewport: { width: 768, height: 820 } });
    await keyboard.goto(`http://127.0.0.1:${server.address().port}${pagePath}`);
    await keyboard.locator('#music-button').focus();
    assert.equal(await keyboard.evaluate(() => document.activeElement.id), 'music-button');
    await keyboard.keyboard.press('Space');
    await keyboard.waitForFunction(() => !document.querySelector('#music').paused &&
      document.querySelector('#music-button').getAttribute('aria-pressed') === 'true', null, { timeout: 10000 });
    assert.equal(await keyboard.locator('#music-button').getAttribute('aria-pressed'), 'true');
    await keyboard.keyboard.press('Space');
    assert.equal(await keyboard.locator('#music').evaluate(audio => audio.paused), true);
    await keyboard.close();

    const failed = await browser.newPage({ viewport: { width: 393, height: 820 } });
    await failed.route('**/valentinemusicbox.opus', route => route.fulfill({ status: 404, body: 'not found' }));
    await failed.goto(`http://127.0.0.1:${server.address().port}${pagePath}`);
    await failed.locator('#music-button').click();
    await failed.waitForFunction(() => document.querySelector('#music-status').textContent.includes('Не удалось'));
    assert.equal(await failed.locator('#music-button').getAttribute('aria-pressed'), 'false');
    assert.match(await failed.locator('#music-status').textContent(), /открыть файл/i);
    await failed.close();
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
});
