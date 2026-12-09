// Optional real-browser regression for the isolated design preview.
// Install playwright-core separately and point CHROMIUM_PATH at a local Chromium:
//   NODE_PATH=/path/to/node_modules CHROMIUM_PATH=/path/to/chromium \
//     node --test design/seasonal_holidays/lighting_preview.browser.test.cjs
// No Playwright dependency or browser is shipped as part of the game.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
let playwrightPath;
try { playwrightPath = require.resolve('playwright-core'); }
catch (error) { if (error.code !== 'MODULE_NOT_FOUND') throw error; }
const chromium = playwrightPath ? require(playwrightPath).chromium : null;
const skipReason = !chromium ? 'install playwright-core to run the optional browser check' :
  !process.env.CHROMIUM_PATH ? 'set CHROMIUM_PATH to a local Chromium executable' : false;

const root = __dirname;
const mime = { '.html': 'text/html; charset=utf-8', '.webp': 'image/webp', '.png': 'image/png' };
const sha = buffer => crypto.createHash('sha256').update(buffer).digest('hex');
const nextPaint = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

function servePreview() {
  const server = http.createServer((req, res) => {
    const requestPath = new URL(req.url, 'http://localhost').pathname;
    const file = path.resolve(root, '.' + (requestPath === '/' ? '/index.html' : requestPath));
    if (!file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
    fs.readFile(file, (error, bytes) => {
      if (error) { res.writeHead(404).end(); return; }
      res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' }).end(bytes);
    });
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function actualAnimations(page) {
  return page.locator('.cabinet-glow-layer, .gift-aura, .gift-glint').evaluateAll(els => els.map(el => ({
    kind: el.classList.contains('gift-glint') ? 'glint' : el.classList.contains('gift-aura') ? 'aura' : 'glow',
    animation: getComputedStyle(el).animationName,
    opacity: Number(getComputedStyle(el).opacity),
    pointerEvents: getComputedStyle(el).pointerEvents,
    animations: el.getAnimations().length,
  })));
}

test('real-time animation, motion preferences and pointer/keyboard selection', { timeout: 180000, skip: skipReason }, async () => {
  const server = await servePreview();
  let browser;
  try {
    const url = `http://127.0.0.1:${server.address().port}/`;
    browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_PATH,
      args: ['--no-sandbox', '--disable-dev-shm-usage'],
      headless: true,
    });
    const desktop = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'no-preference' });
    const page = await desktop.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('response', response => { if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`); });
    await page.goto(url, { waitUntil: 'networkidle' });
    assert.equal(await page.locator('img').evaluateAll(async els => {
      await Promise.all(els.map(el => el.decode()));
      return els.filter(el => el.naturalWidth > 0).length;
    }), 40);

    for (const width of [320, 393, 768, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      const metrics = await page.evaluate(() => {
        const scene = document.querySelector('#scene').getBoundingClientRect();
        const boxes = [...document.querySelectorAll('.shelf-hit')].map(el => el.getBoundingClientRect());
        const controls = [...document.querySelectorAll('button, label.sample-toggle')].map(el => el.getBoundingClientRect());
        return {
          client: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth,
          targets: boxes.length, minWidth: Math.min(...boxes.map(box => box.width)),
          minHeight: Math.min(...boxes.map(box => box.height)),
          inside: boxes.every(box => box.left >= scene.left - 1 && box.right <= scene.right + 1 &&
            box.top >= scene.top - 1 && box.bottom <= scene.bottom + 1),
          overlap: boxes.some((a, i) => boxes.some((b, j) => i < j && a.left < b.right - .01 &&
            a.right > b.left + .01 && a.top < b.bottom - .01 && a.bottom > b.top + .01)),
          controls: controls.every(box => box.width >= 44 && box.height >= 44),
        };
      });
      assert.equal(metrics.scroll, metrics.client);
      assert.equal(metrics.targets, 20);
      assert(metrics.minWidth >= 44 && metrics.minHeight >= 44 && metrics.inside && !metrics.overlap && metrics.controls,
        JSON.stringify({ width, metrics }));
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    for (let stage = 0; stage <= 5; stage++) {
      await page.locator(`[data-stage-button="${stage}"]`).click();
      for (const view of ['showcase', 'hangar']) {
        await page.locator(`[data-view="${view}"]`).click();
        assert.equal(await page.locator('.light-layer[data-visible="true"]').count(), stage);
        assert.equal(await page.locator('.cabinet-glow-layer[data-visible="true"]').count(), Math.min(stage, 4));
        assert.equal(await page.locator('.gift-glint').count(), 12);
        assert.equal(await page.locator('.gift-aura').count(), 8);
        assert(await page.locator('.gift-glint').evaluateAll(els => els.every(el =>
          getComputedStyle(el).display !== 'none' && getComputedStyle(el).animationName === 'micro-glint')));
        assert(await page.locator('.gift-aura').evaluateAll(els => els.every(el =>
          getComputedStyle(el).display !== 'none' && getComputedStyle(el).animationName === 'gift-shimmer')));
      }
    }
    await page.locator('[data-view="showcase"]').click();
    // A real keyboard focus ring remains available, without requiring a
    // persistent selected-item border after a pointer/touch activation.
    await page.locator('.shelf-item').first().focus();
    await page.keyboard.press('Tab');
    const keyboard = page.locator('.shelf-item').nth(1);
    assert(await keyboard.evaluate(el => el.matches(':focus-visible')));
    assert.equal(await keyboard.locator('.shelf-hit').evaluate(el => getComputedStyle(el).stroke), 'rgb(255, 214, 139)');
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('#gift-info').textContent(), 'Кузня: Кованый фонарь-сердце');

    // Observe the running aura without time-seeking: at stage zero the lamp
    // glows are hidden, and glints are temporarily hidden to isolate the aura.
    await page.locator('[data-stage-button="0"]').click();
    await page.locator('.gift-glint').evaluateAll(els => els.forEach(el => { el.style.visibility = 'hidden'; }));
    await page.locator('#scene').scrollIntoViewIfNeeded();
    const clip = await page.locator('#scene').boundingBox();
    const first = await page.screenshot({ clip });
    const before = await page.locator('.gift-aura').first().evaluate(el => el.getAnimations()[0].currentTime);
    await page.waitForTimeout(1000);
    const second = await page.screenshot({ clip });
    const after = await page.locator('.gift-aura').first().evaluate(el => el.getAnimations()[0].currentTime);
    assert(after > before + 500, `aura timeline did not advance: ${before} → ${after}`);
    assert.notEqual(sha(first), sha(second), 'running gift auras did not change painted pixels');
    await page.locator('.gift-glint').evaluateAll(els => els.forEach(el => { el.style.removeProperty('visibility'); }));
    await page.locator('[data-stage-button="5"]').click();
    let animations = await actualAnimations(page);
    assert.equal(animations.length, 24);
    assert(animations.filter(item => item.kind === 'glow').every(item => item.animation === 'warm-glow' && item.pointerEvents === 'none'));
    assert(animations.filter(item => item.kind === 'aura').every(item => item.animation === 'gift-shimmer' && item.pointerEvents === 'none'));
    assert(animations.filter(item => item.kind === 'glint').every(item => item.animation === 'micro-glint' && item.pointerEvents === 'none'));
    await page.locator('#motion-toggle').uncheck(); await nextPaint(page);
    animations = await actualAnimations(page);
    assert(animations.every(item => item.animation === 'none' && item.animations === 0));
    assert(animations.filter(item => item.kind === 'glow').every(item => item.opacity === .78));
    assert(animations.filter(item => item.kind === 'aura').every(item => item.opacity === .42));
    assert(animations.filter(item => item.kind === 'glint').every(item => item.opacity === .18));
    await page.locator('#scene').scrollIntoViewIfNeeded();
    const staticClip = await page.locator('#scene').boundingBox();
    const still1 = await page.screenshot({ clip: staticClip });
    await page.waitForTimeout(1000);
    const still2 = await page.screenshot({ clip: staticClip });
    assert.equal(sha(still1), sha(still2), 'motion-off scene is not static');
    await page.locator('[data-view="hangar"]').click();
    assert.equal(await page.locator('#scene').getAttribute('data-motion'), 'off');
    await page.locator('#samples-toggle').uncheck();
    assert.equal(await page.locator('#sample-gifts').evaluate(el => getComputedStyle(el).display), 'none');
    assert.equal(await page.locator('.cabinet-glow-layer[data-visible="true"]').count(), 4);
    await page.locator('#samples-toggle').check();
    await page.locator('[data-view="showcase"]').click();
    await page.locator('#motion-toggle').check();
    await page.emulateMedia({ reducedMotion: 'reduce' }); await nextPaint(page);
    animations = await actualAnimations(page);
    assert(animations.every(item => item.animation === 'none' && item.animations === 0));
    assert(animations.filter(item => item.kind === 'glow').every(item => item.opacity === .78));
    assert(animations.filter(item => item.kind === 'aura').every(item => item.opacity === .42));
    assert(animations.filter(item => item.kind === 'glint').every(item => item.opacity === .18));
    assert.notEqual(await page.locator('.reduced-motion-note').evaluate(el => getComputedStyle(el).display), 'none');
    await page.locator('#motion-toggle').uncheck(); await page.locator('#motion-toggle').check();
    await nextPaint(page);
    assert((await actualAnimations(page)).every(item => item.animation === 'none'));
    await page.emulateMedia({ reducedMotion: 'no-preference' }); await nextPaint(page);
    assert((await actualAnimations(page)).every(item => item.animation !== 'none'));
    assert.deepEqual(errors, []);
    await desktop.close();

    for (const width of [320, 393]) {
      const mobile = await browser.newContext({
        viewport: { width, height: width === 320 ? 568 : 820 },
        deviceScaleFactor: 1, hasTouch: true, isMobile: true, reducedMotion: 'no-preference',
      });
      const p = await mobile.newPage();
      const mobileErrors = [];
      p.on('pageerror', error => mobileErrors.push(error.message));
      await p.goto(url, { waitUntil: 'networkidle' });
      // At actual mobile widths, isolate the aura and observe real painted
      // frames rather than assuming desktop animation applies to touch devices.
      await p.locator('[data-stage-button="0"]').tap();
      await p.locator('.gift-glint').evaluateAll(els => els.forEach(el => { el.style.visibility = 'hidden'; }));
      const aura = p.locator('.gift-aura').first();
      const mobileTime1 = await aura.evaluate(el => el.getAnimations()[0].currentTime);
      const mobileFrame1 = await p.locator('#scene').screenshot();
      await p.waitForTimeout(850);
      const mobileFrame2 = await p.locator('#scene').screenshot();
      const mobileTime2 = await aura.evaluate(el => el.getAnimations()[0].currentTime);
      assert(mobileTime2 > mobileTime1 + 400, `mobile aura timeline did not advance at ${width}px`);
      assert.notEqual(sha(mobileFrame1), sha(mobileFrame2), `mobile aura did not repaint at ${width}px`);
      await p.locator('.gift-glint').evaluateAll(els => els.forEach(el => { el.style.removeProperty('visibility'); }));
      await p.locator('[data-stage-button="5"]').tap();
      for (let i = 0; i < 20; i++) {
        const slot = p.locator('.shelf-item').nth(i);
        const expected = await slot.evaluate(el => `${el.dataset.region}: ${el.dataset.name}`);
        await slot.locator('.shelf-hit').tap();
        assert.equal(await p.locator('#gift-info').textContent(), expected);
        const hit = await slot.locator('.shelf-hit').evaluate(el => ({
          stroke: getComputedStyle(el).stroke, fill: getComputedStyle(el).fill,
          focused: el.parentElement.matches(':focus-visible'),
        }));
        assert.deepEqual(hit, { stroke: 'rgba(0, 0, 0, 0)', fill: 'rgba(0, 0, 0, 0)', focused: false }, `touch ${width}, item ${i}`);
        assert.equal(await slot.getAttribute('aria-pressed'), 'true');
      }
      for (const selector of ['.gift-glint', '.gift-aura']) {
        const ids = await p.locator(selector).evaluateAll(els => els.map(el => el.closest('.shelf-item').dataset.giftId));
        for (const id of ids) {
          const slot = p.locator(`.shelf-item[data-gift-id="${id}"]`), effect = slot.locator(selector);
          await slot.locator('.shelf-hit').evaluate(el => el.scrollIntoView({ block: 'center' }));
          const box = await effect.boundingBox();
          const x = box.x + box.width / 2, y = box.y + box.height / 2;
          const underlying = await p.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('.shelf-item')?.dataset.giftId, { x, y });
          assert.equal(underlying, id, `${selector} intercepts touch for ${id}`);
          await p.touchscreen.tap(x, y);
          assert.equal(await p.locator('#gift-info').textContent(), await slot.evaluate(el => `${el.dataset.region}: ${el.dataset.name}`));
        }
      }
      assert.deepEqual(mobileErrors, []);
      await mobile.close();
    }

    const isolated = await browser.newContext({ viewport: { width: 1024, height: 900 }, reducedMotion: 'no-preference' });
    const parent = await isolated.newPage();
    const isolatedErrors = [];
    let requests = 0;
    parent.on('pageerror', error => isolatedErrors.push(error.message));
    await parent.route('**/*', route => { requests++; return route.abort(); });
    await parent.setContent('<iframe title="preview" sandbox="allow-scripts" style="width:100%;height:850px;border:0"></iframe>');
    const standalone = fs.readFileSync(path.join(root, 'valentine_preview_standalone.html'), 'utf8');
    await parent.locator('iframe').evaluate((frame, html) => { frame.srcdoc = html; }, standalone);
    const frame = parent.frameLocator('iframe');
    await frame.locator('#scene').waitFor();
    const references = await frame.locator('img, svg image').evaluateAll(els => els.map(el => el.getAttribute('src') || el.getAttribute('href')));
    assert.equal(references.length, 64);
    assert(references.every(reference => reference.startsWith('data:image/')));
    assert(await frame.locator('img').evaluateAll(async els => {
      await Promise.all(els.map(el => el.decode())); return els.every(el => el.naturalWidth > 0);
    }));
    await frame.locator('[data-stage-button="0"]').click();
    // Isolate each kind of effect, so motion in one cannot mask a failure of
    // the other in the self-contained sandbox preview.
    for (const [selector, hidden] of [['.gift-glint', '.gift-aura'], ['.gift-aura', '.gift-glint']]) {
      await frame.locator(hidden).evaluateAll(els => els.forEach(el => { el.style.visibility = 'hidden'; }));
      const effect = frame.locator(selector).first();
      const sandboxBefore = await effect.evaluate(el => el.getAnimations()[0].currentTime);
      const sandboxFrame1 = await frame.locator('#scene').screenshot();
      await parent.waitForTimeout(800);
      const sandboxFrame2 = await frame.locator('#scene').screenshot();
      const sandboxAfter = await effect.evaluate(el => el.getAnimations()[0].currentTime);
      assert(sandboxAfter > sandboxBefore + 400, `sandbox ${selector} is not running: ${sandboxBefore} → ${sandboxAfter}`);
      assert.notEqual(sha(sandboxFrame1), sha(sandboxFrame2), `sandbox ${selector} did not change painted pixels`);
      await frame.locator(hidden).evaluateAll(els => els.forEach(el => { el.style.removeProperty('visibility'); }));
    }
    const glint = frame.locator('.gift-glint').first();
    await frame.locator('.shelf-item[data-gift-id="val_air_balloon"] .shelf-hit').click();
    assert.equal(await frame.locator('#gift-info').textContent(), 'Разлом: Сердечный воздушный шар');
    assert.equal(await frame.locator('.shelf-item[data-gift-id="val_air_balloon"] .shelf-hit').evaluate(el => getComputedStyle(el).stroke), 'rgba(0, 0, 0, 0)');
    await frame.locator('#motion-toggle').uncheck();
    assert.equal(await glint.evaluate(el => getComputedStyle(el).animationName), 'none');
    assert.equal(await frame.locator('.gift-aura').first().evaluate(el => getComputedStyle(el).animationName), 'none');
    assert.equal(requests, 0);
    assert.deepEqual(isolatedErrors, []);
    await isolated.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});
