// Run with: node --test design/seasonal_holidays/post_collection/preview.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createRequire } = require('node:module');
const raidRequire = createRequire(path.resolve(__dirname, '../../../miniapp_preview/package.json'));
const { JSDOM } = raidRequire('jsdom');

const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
function openPreview(source = html) {
  return new JSDOM(source, { runScripts: 'dangerously', url: 'https://preview.invalid/' });
}

test('two distinct valentines belong to the same pilot and the same canonical nemesis', () => {
  const dom = openPreview();
  const { document } = dom.window;
  const cards = [...document.querySelectorAll('[data-valentine-id]')];
  assert.deepEqual(cards.map(card => card.dataset.valentineId), ['val_card_sauren_thief_01', 'val_card_sauren_thief_02']);
  assert.deepEqual(cards.map(card => card.dataset.recipient), ['Sauren', 'Sauren']);
  assert.deepEqual(cards.map(card => card.dataset.authorType), ['13', '13']);
  for (const language of ['ru', 'en']) {
    assert.notEqual(cards[0].querySelector(`p[lang="${language}"]`).textContent,
      cards[1].querySelector(`p[lang="${language}"]`).textContent);
  }
  assert.notEqual(cards[0].querySelector('.note-mark svg').innerHTML,
    cards[1].querySelector('.note-mark svg').innerHTML);
  const config = fs.readFileSync(path.resolve(__dirname, '../../../miniapp_preview/src/config_data.js'), 'utf8');
  const mortal = config.match(/export const MORTAL_BY_RACE\s*=\s*\{([^}]+)\}/s);
  assert.ok(mortal);
  assert.match(mortal[1], /\bSauren\s*:\s*13\b/);
  assert.match(config, /Sauren\s*:\s*'quartermaster'/);
  const mobileSource = fs.readFileSync(path.join(__dirname, 'mobile_review.html'), 'utf8');
  const mobile = openPreview(mobileSource);
  const mobileCards = [...mobile.window.document.querySelectorAll('[data-valentine-id]')];
  assert.deepEqual(mobileCards.map(card => card.dataset.valentineId), cards.map(card => card.dataset.valentineId));
  assert.deepEqual(mobileCards.map(card => card.querySelector('p').textContent),
    cards.map(card => card.querySelector('p[lang="ru"]').textContent));
  assert.notEqual(mobileCards[0].querySelector('svg').innerHTML, mobileCards[1].querySelector('svg').innerHTML);
  for (const image of mobile.window.document.querySelectorAll('img')) {
    assert.ok(fs.existsSync(path.join(__dirname, image.getAttribute('src'))), image.getAttribute('src'));
  }
  mobile.window.close();
  dom.window.close();
});

test('pilot pin and mech decoration are independently switchable without changing the cards', () => {
  const dom = openPreview();
  const { document, Event } = dom.window;
  const page = document.querySelector('#page');
  const pin = document.querySelector('#pilot-pin-toggle');
  const decoration = document.querySelector('#mech-decor-toggle');
  assert.equal(page.dataset.pilotPin, 'true');
  assert.equal(page.dataset.mechDecor, 'true');
  assert.equal(document.querySelectorAll('.mech-decor').length, 4);
  assert.equal(document.querySelectorAll('.mech-card').length, 4);
  for (const phase of ['before', 'after']) {
    const cards = [...document.querySelectorAll(`[data-phase="${phase}"] .mech-card`)];
    assert.deepEqual(cards.map(card => card.dataset.mechId), ['rogue', 'adventurer']);
    assert.ok(cards.every(card => card.querySelector('.mech-decor')));
  }
  assert.equal(document.querySelector('[data-phase="before"] [data-pilot-id="Sauren"]').dataset.mechId, 'rogue');
  assert.equal(document.querySelector('[data-phase="after"] [data-pilot-id="Sauren"]').dataset.mechId, 'adventurer');
  pin.checked = false; pin.dispatchEvent(new Event('change', { bubbles: true }));
  assert.equal(page.dataset.pilotPin, 'false');
  assert.equal(page.dataset.mechDecor, 'true');
  decoration.checked = false; decoration.dispatchEvent(new Event('change', { bubbles: true }));
  assert.equal(page.dataset.mechDecor, 'false');
  assert.equal(page.dataset.pilotPin, 'false');
  pin.checked = true; pin.dispatchEvent(new Event('change', { bubbles: true }));
  assert.equal(page.dataset.pilotPin, 'true');
  assert.equal(page.dataset.mechDecor, 'false');
  assert.equal(document.querySelectorAll('[data-valentine-id]').length, 2);
  dom.window.close();
});

test('the two texts switch together between RU and EN without changing their identity', () => {
  const dom = openPreview();
  const { document } = dom.window;
  document.querySelector('[data-language-button="en"]').click();
  assert.equal(document.querySelector('#notes').dataset.language, 'en');
  assert.equal(document.querySelector('[data-language-button="en"]').getAttribute('aria-pressed'), 'true');
  assert.equal(document.querySelector('[data-language-button="ru"]').getAttribute('aria-pressed'), 'false');
  assert.equal(document.querySelectorAll('article.note p[lang="en"]').length, 2);
  assert.equal(document.querySelectorAll('[data-valentine-id]').length, 2);
  document.querySelector('[data-language-button="ru"]').click();
  assert.equal(document.querySelector('#notes').dataset.language, 'ru');
  dom.window.close();
});

test('standalone preview is current and contains no externally referenced images', () => {
  execFileSync('python3', [path.join(__dirname, 'make_standalone.py'), '--check'], { stdio: 'pipe' });
  const standalone = fs.readFileSync(path.join(__dirname, 'valentine_post_collection_standalone.html'), 'utf8');
  const dom = openPreview(standalone);
  const images = [...dom.window.document.querySelectorAll('img')];
  assert.ok(images.length >= 10);
  for (const image of images) assert.match(image.getAttribute('src'), /^data:image\/webp;base64,/);
  assert.equal(dom.window.document.querySelectorAll('[data-valentine-id]').length, 2);
  dom.window.close();
});
