// Run with: node --test design/seasonal_holidays/lighting_preview.test.cjs
// jsdom is already a development dependency of miniapp_preview.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createRequire } = require('node:module');
const raidRequire = createRequire(path.resolve(__dirname, '../../miniapp_preview/package.json'));
const { JSDOM } = raidRequire('jsdom');

const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
function openPreview() {
  return new JSDOM(html, { runScripts: 'dangerously', url: 'https://preview.invalid/' });
}
function visibleStages(doc, selector) {
  return [...doc.querySelectorAll(selector)]
    .filter(layer => layer.dataset.visible === 'true')
    .map(layer => Number(layer.dataset.stage));
}
function visibleLayers(doc) {
  return visibleStages(doc, '.light-layer');
}

test('background is a separate image and the example starts fully lit', () => {
  const dom = openPreview();
  const { document } = dom.window;
  const image = document.querySelector('#art > image');
  assert.equal(image.getAttribute('href'), 'valentine_mail_sorting_concept.png');
  assert.equal(image.getAttribute('width'), '1152');
  assert.equal(image.getAttribute('height'), '2064');
  const cabinet = document.querySelector('#cabinet-layer');
  const velvet = document.querySelector('#velvet-layer');
  assert.equal(cabinet.getAttribute('href'), 'sorting_cabinet_v2.webp');
  assert.equal(cabinet.getAttribute('preserveAspectRatio'), 'none');
  assert.equal(velvet.getAttribute('href'), 'sorting_cabinet_velvet.webp');
  for (const attr of ['x', 'y', 'width', 'height', 'preserveAspectRatio']) {
    assert.equal(velvet.getAttribute(attr), cabinet.getAttribute(attr));
  }
  assert.equal(velvet.previousElementSibling, cabinet);
  assert.equal(velvet.nextElementSibling.id, 'cabinet-glow');
  assert.equal(document.querySelector('#cabinet-glow').nextElementSibling.id, 'sample-gifts');
  assert.equal(document.querySelector('#pillow-shape').getAttribute('href'), 'sorting_cabinet_pillow.webp');
  assert.equal(document.querySelectorAll('.gift-cushion').length, 20);
  assert.equal(document.querySelector('#lights').getAttribute('aria-hidden'), 'true');
  assert.equal(document.querySelector('#sample-gifts').getAttribute('aria-hidden'), 'false');
  assert.equal(document.querySelectorAll('#sample-gifts > .shelf-item').length, 20);
  assert.equal(document.querySelector('#sample-gifts').dataset.visible, 'true');
  assert.equal(document.querySelector('#scene').dataset.surface, 'showcase');
  assert.deepEqual(visibleLayers(document), [1, 2, 3, 4, 5]);
  assert.equal(document.querySelector('[data-stage-button="5"]').getAttribute('aria-pressed'), 'true');
  dom.window.close();
});

test('all six control states switch only the separate light layers', () => {
  const dom = openPreview();
  const { document } = dom.window;
  assert.match(document.querySelector('.light-caveat').textContent, /Лампы шкафа.*не гаснут/);
  for (let stage = 0; stage <= 5; stage++) {
    document.querySelector(`[data-stage-button="${stage}"]`).click();
    assert.deepEqual(visibleLayers(document), Array.from({ length: stage }, (_, index) => index + 1));
    assert.equal(document.querySelectorAll('[data-stage-button][aria-pressed="true"]').length, 1);
    assert.equal(document.querySelector(`[data-stage-button="${stage}"]`).getAttribute('aria-pressed'), 'true');
    assert.equal(document.querySelector('#cabinet-layer').getAttribute('href'), 'sorting_cabinet_v2.webp');
    assert.equal(document.querySelector('#velvet-layer').getAttribute('href'), 'sorting_cabinet_velvet.webp');
    assert.equal(document.querySelector('#sample-gifts').dataset.visible, 'true');
  }
  document.querySelector('[data-stage-button="0"]').click();
  assert.equal(document.querySelector('#stage-name').textContent, 'Исходный свет');
  dom.window.close();
});

test('staged glow and always-available gift glints do not block targets', () => {
  const dom = openPreview();
  const { document } = dom.window;
  const glow = document.querySelector('#cabinet-glow');
  const auras = [...document.querySelectorAll('.gift-aura')];
  const glints = [...document.querySelectorAll('.gift-glint')];
  assert.equal(glow.getAttribute('aria-hidden'), 'true');
  assert.equal(glow.getAttribute('pointer-events'), 'none');
  assert.equal(document.querySelectorAll('.cabinet-glow-layer').length, 4);
  assert.equal(auras.length, 8);
  assert.deepEqual(auras.map(aura => aura.parentElement.dataset.giftId), [
    'val_fire_lantern', 'val_fire_chocolates', 'val_air_balloon', 'val_air_compass',
    'val_earth_bouquet', 'val_earth_ring', 'val_water_pearl', 'val_water_mirror',
  ]);
  assert.equal(new Set(auras.map(aura => aura.style.getPropertyValue('--aura-delay'))).size, 8);
  assert.ok(auras.every(aura => aura.getAttribute('fill') === 'url(#gift-aura-gradient)' &&
    aura.getAttribute('pointer-events') === 'none' && aura.getAttribute('aria-hidden') === 'true' &&
    aura.nextElementSibling.classList.contains('gift-cushion')));
  assert.equal(glints.length, 12);
  assert.deepEqual(glints.map(glint => glint.parentElement.dataset.giftId), [
    'val_fire_rose', 'val_fire_clockwork', 'val_fire_chocolates',
    'val_air_balloon', 'val_air_bird', 'val_air_compass',
    'val_earth_bouquet', 'val_earth_ring', 'val_earth_cookies',
    'val_water_pearl', 'val_water_globe', 'val_water_mirror',
  ]);
  assert.equal(new Set(glints.map(glint => glint.style.getPropertyValue('--glint-delay'))).size, 12);
  assert.ok(glints.every(glint => glint.getAttribute('href') === '#sparkle-shape' &&
    glint.getAttribute('aria-hidden') === 'true' && glint.getAttribute('pointer-events') === 'none' &&
    !glint.hasAttribute('data-visible')));
  for (let stage = 0; stage <= 5; stage++) {
    document.querySelector(`[data-stage-button="${stage}"]`).click();
    assert.deepEqual(visibleLayers(document), Array.from({ length: stage }, (_, i) => i + 1));
    assert.deepEqual(visibleStages(document, '.cabinet-glow-layer'),
      Array.from({ length: Math.min(stage, 4) }, (_, i) => i + 1));
    // Baked-in lamps also illuminate displayed gifts at stage zero, so the
    // movement switch does not silently stop the highlights at lower stages.
    assert.ok([...auras, ...glints].every(effect => !effect.hasAttribute('data-visible')));
  }
  dom.window.close();
});

test('gift auras breathe slowly with a visible range', () => {
  const dom = openPreview();
  const { document } = dom.window;
  const rules = [...document.styleSheets[0].cssRules];
  const auraStyle = rules.find(rule => rule.selectorText === '.gift-aura');
  assert.match(auraStyle.style.getPropertyValue('animation'), /gift-shimmer 4\.8s ease-in-out infinite/);
  const animation = rules.find(rule => rule.name === 'gift-shimmer');
  const low = [...animation.cssRules].find(rule => rule.keyText.includes('0%'));
  const high = [...animation.cssRules].find(rule => rule.keyText === '50%');
  assert.equal(Number(low.style.getPropertyValue('opacity')), .08);
  assert.equal(Number(high.style.getPropertyValue('opacity')), 1);
  dom.window.close();
});

test('motion control is independent of view, stages and hiding gifts', () => {
  const dom = openPreview();
  const { document, Event } = dom.window;
  const scene = document.querySelector('#scene');
  const motion = document.querySelector('#motion-toggle');
  const gifts = document.querySelector('#samples-toggle');
  assert.equal(motion.checked, true);
  assert.equal(motion.getAttribute('aria-controls'), 'cabinet-glow sample-gifts');
  assert.equal(scene.dataset.motion, 'on');
  motion.checked = false; motion.dispatchEvent(new Event('change', { bubbles: true }));
  assert.equal(scene.dataset.motion, 'off');
  document.querySelector('[data-stage-button="2"]').click();
  document.querySelector('[data-view="hangar"]').click();
  assert.equal(scene.dataset.motion, 'off');
  assert.deepEqual(visibleStages(document, '.cabinet-glow-layer'), [1, 2]);
  gifts.checked = false; gifts.dispatchEvent(new Event('change', { bubbles: true }));
  assert.equal(document.querySelector('#sample-gifts').dataset.visible, 'false');
  assert.deepEqual(visibleStages(document, '.cabinet-glow-layer'), [1, 2]);
  gifts.checked = true; gifts.dispatchEvent(new Event('change', { bubbles: true }));
  document.querySelector('[data-view="showcase"]').click();
  assert.equal(scene.dataset.motion, 'off');
  assert.equal(document.querySelectorAll('.gift-glint').length, 12);
  assert.equal(document.querySelectorAll('.gift-aura').length, 8);
  assert.ok([...document.querySelectorAll('.gift-glint, .gift-aura')].every(effect => !effect.hasAttribute('data-visible')));
  motion.checked = true; motion.dispatchEvent(new Event('change', { bubbles: true }));
  assert.equal(scene.dataset.motion, 'on');

  // jsdom does not emulate the media query; verify its declarations here and
  // exercise the actual computed styles separately in a real browser.
  const media = [...document.styleSheets[0].cssRules]
    .find(rule => rule.conditionText === '(prefers-reduced-motion: reduce)');
  assert.ok(media, 'reduced-motion override is present');
  for (const selector of ['.cabinet-glow-layer', '.gift-aura', '.gift-glint']) {
    const rule = [...media.cssRules].find(entry => entry.selectorText === selector);
    assert.equal(rule?.style.getPropertyValue('animation'), 'none');
    assert.ok(Number(rule.style.getPropertyValue('opacity')) > 0, 'static light remains visible');
  }
  dom.window.close();
});

test('crop and light share one coordinate system and stage survives view changes', () => {
  const dom = openPreview();
  const { document } = dom.window;
  document.querySelector('[data-stage-button="3"]').click();
  document.querySelector('[data-view="showcase"]').click();
  assert.equal(document.querySelector('#art').getAttribute('viewBox'), '260 930 680 850');
  assert.equal(document.querySelector('#scene').dataset.surface, 'showcase');
  assert.deepEqual(visibleLayers(document), [1, 2, 3]);
  document.querySelector('[data-view="hangar"]').click();
  assert.equal(document.querySelector('#art').getAttribute('viewBox'), '0 0 1152 2064');
  assert.equal(document.querySelector('#scene').dataset.surface, 'hangar');
  assert.deepEqual(visibleLayers(document), [1, 2, 3]);
  assert.equal(document.querySelectorAll('[data-view][aria-pressed="true"]').length, 1);
  dom.window.close();
});

test('sample gifts and gallery background can be changed independently of the lights', () => {
  const dom = openPreview();
  const { document, Event } = dom.window;
  document.querySelector('[data-stage-button="2"]').click();
  const toggle = document.querySelector('#samples-toggle');
  toggle.checked = false;
  toggle.dispatchEvent(new Event('change', { bubbles: true }));
  assert.equal(document.querySelector('#sample-gifts').dataset.visible, 'false');
  assert.equal(document.querySelector('#sample-gifts').getAttribute('aria-hidden'), 'true');
  assert.ok([...document.querySelectorAll('.shelf-item')].every(slot => slot.getAttribute('tabindex') === '-1'));
  assert.match(document.querySelector('#gift-info').textContent, /Подарки скрыты/);
  assert.deepEqual(visibleLayers(document), [1, 2]);
  document.querySelector('[data-backdrop-button="light"]').click();
  assert.equal(document.querySelector('#samples').dataset.backdrop, 'light');
  assert.equal(document.querySelector('[data-backdrop-button="light"]').getAttribute('aria-pressed'), 'true');
  toggle.checked = true;
  toggle.dispatchEvent(new Event('change', { bubbles: true }));
  assert.equal(document.querySelector('#sample-gifts').dataset.visible, 'true');
  assert.equal(document.querySelector('#sample-gifts').getAttribute('aria-hidden'), 'false');
  assert.ok([...document.querySelectorAll('.shelf-item')].every(slot => slot.getAttribute('tabindex') === '0'));
  assert.deepEqual(visibleLayers(document), [1, 2]);
  dom.window.close();
});

test('the draft gallery has five catalog entries per region and marks missing art', () => {
  const catalog = JSON.parse(fs.readFileSync(path.join(__dirname, 'gift_catalog.json'), 'utf8'));
  const gifts = catalog.regions.flatMap(region => region.gifts);
  const readyIds = gifts.filter(gift => gift.ready).map(gift => gift.id);
  const pendingIds = gifts.filter(gift => !gift.ready).map(gift => gift.id);
  assert.equal(gifts.length, 20);
  assert.deepEqual(catalog.regions.map(region => region.gifts.length), [5, 5, 5, 5]);
  assert.equal(new Set(gifts.map(gift => gift.id)).size, 20);

  const dom = openPreview();
  const { document } = dom.window;
  const cards = [...document.querySelectorAll('.sample-card')];
  assert.deepEqual(cards.map(card => card.dataset.giftId), gifts.map(gift => gift.id));
  assert.deepEqual(cards.filter(card => card.dataset.status === 'ready').map(card => card.dataset.giftId), readyIds);
  assert.deepEqual(cards.filter(card => card.dataset.status === 'pending').map(card => card.dataset.giftId), pendingIds);
  assert.equal(document.querySelectorAll('.sample-card[data-status="pending"] img').length, 0);
  assert.equal(document.querySelectorAll('.sample-card[data-status="ready"] img').length, readyIds.length);
  assert.deepEqual([...document.querySelectorAll('.sample-tile')].map(tile => tile.dataset.giftId), readyIds);
  assert.match(document.querySelector('#samples-title').textContent, new RegExp(`${readyIds.length} из 20`));
  assert.equal(document.querySelectorAll('.region').length, 4);
  const slots = [...document.querySelectorAll('.shelf-item')];
  assert.deepEqual(slots.map(slot => slot.dataset.giftId), gifts.map(gift => gift.id));
  assert.deepEqual(slots.map(slot => slot.dataset.region), catalog.regions.flatMap(region => region.gifts.map(() => region.name_ru)));
  assert.ok(slots.every(slot => slot.querySelector('.gift-icon').getAttribute('href') === `samples/${slot.dataset.giftId}.webp`));
  const giftOffsets = { val_fire_rose: 8, val_air_balloon: 7, val_air_bird: 10, val_air_kite: 15, val_earth_bouquet: 8, val_water_mirror: 8 };
  for (const [index, slot] of slots.entries()) {
    const row = Math.floor(index / 5), col = index % 5;
    const baseline = [1117, 1321, 1504, 1706][row] + (row === 0 ? col * 3 : 0);
    const hit = slot.querySelector('.shelf-hit');
    const cushion = slot.querySelector('.gift-cushion');
    const gift = slot.querySelector('.gift-icon');
    assert.equal(Number(hit.getAttribute('x')), 320 + col * 112);
    assert.equal(Number(hit.getAttribute('y')), baseline - 170);
    assert.equal(Number(hit.getAttribute('width')), 112);
    assert.equal(Number(hit.getAttribute('height')), 180);
    assert.equal(cushion.getAttribute('href'), '#pillow-shape');
    assert.equal(Number(cushion.getAttribute('x')), 324 + col * 112);
    assert.equal(Number(cushion.getAttribute('y')), baseline - 34);
    assert.equal(Number(gift.getAttribute('y')), baseline - 115 + (giftOffsets[slot.dataset.giftId] || 0));
    assert.equal(cushion.getAttribute('pointer-events'), 'none');
    assert.equal(gift.getAttribute('pointer-events'), 'none');
  }
  dom.window.close();
});

test('selection adds no persistent or hover frame, but keyboard focus remains visible', () => {
  const dom = openPreview();
  const { document } = dom.window;
  const rules = [...document.styleSheets[0].cssRules].filter(rule => rule.selectorText);
  assert.ok(!rules.some(rule => /\.shelf-item(?::hover|\[data-selected)/.test(rule.selectorText)));
  const focus = rules.find(rule => rule.selectorText === '.shelf-item:focus-visible .shelf-hit');
  assert.equal(focus?.style.getPropertyValue('stroke'), '#ffd68b');
  const balloon = document.querySelector('.shelf-item[data-gift-id="val_air_balloon"]');
  balloon.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
  assert.equal(balloon.dataset.selected, 'true');
  assert.equal(document.querySelector('#gift-info').textContent, 'Разлом: Сердечный воздушный шар');
  dom.window.close();
});

test('large-view selection reports individual gifts and survives changing views and light', () => {
  const dom = openPreview();
  const { document, MouseEvent, KeyboardEvent, Event } = dom.window;
  const rose = document.querySelector('[data-gift-id="val_fire_rose"].shelf-item');
  const bird = document.querySelector('[data-gift-id="val_air_bird"].shelf-item');
  rose.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  assert.equal(document.querySelector('#gift-info').textContent, 'Кузня: Сварная роза');
  assert.equal(rose.getAttribute('aria-pressed'), 'true');
  bird.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
  assert.equal(document.querySelector('#gift-info').textContent, 'Разлом: Заводная птичка');
  assert.equal(bird.getAttribute('aria-pressed'), 'true');
  assert.equal(rose.getAttribute('aria-pressed'), 'false');
  document.querySelector('[data-stage-button="2"]').click();
  document.querySelector('[data-view="hangar"]').click();
  assert.equal(document.querySelector('#sample-gifts').getAttribute('aria-hidden'), 'true');
  assert.equal(bird.getAttribute('tabindex'), '-1');
  rose.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  assert.equal(bird.getAttribute('aria-pressed'), 'true');
  assert.match(document.querySelector('#gift-info').textContent, /Витрина/);
  document.querySelector('[data-view="showcase"]').click();
  assert.equal(bird.getAttribute('tabindex'), '0');
  assert.equal(document.querySelector('#gift-info').textContent, 'Разлом: Заводная птичка');
  assert.deepEqual(visibleLayers(document), [1, 2]);
  const toggle = document.querySelector('#samples-toggle');
  toggle.checked = false; toggle.dispatchEvent(new Event('change', { bubbles: true }));
  rose.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  assert.equal(bird.getAttribute('aria-pressed'), 'true');
  assert.match(document.querySelector('#gift-info').textContent, /Подарки скрыты/);
  toggle.checked = true; toggle.dispatchEvent(new Event('change', { bubbles: true }));
  assert.equal(document.querySelector('#gift-info').textContent, 'Разлом: Заводная птичка');
  dom.window.close();
});

test('gallery and self-contained preview match their source images and catalog', () => {
  for (const script of ['render_gift_gallery.py', 'render_cabinet_gifts.py', 'make_standalone_preview.py']) {
    execFileSync('python3', [path.join(__dirname, script), '--check'], { stdio: 'pipe' });
  }
  const inlineHtml = fs.readFileSync(path.join(__dirname, 'valentine_preview_standalone.html'), 'utf8');
  const dom = new JSDOM(inlineHtml, { runScripts: 'dangerously', url: 'https://preview.invalid/' });
  const { document } = dom.window;
  const images = [...document.querySelectorAll('img, svg image')];
  assert.equal(images.length, 64);
  assert.equal(document.querySelectorAll('.gift-cushion').length, 20);
  for (const image of images) {
    const reference = image.getAttribute('src') || image.getAttribute('href');
    assert.match(reference, /^data:image\/(?:png|webp);base64,/);
  }
  assert.equal(document.querySelectorAll('.sample-card').length, 20);
  assert.equal(document.querySelectorAll('.gift-aura').length, 8);
  assert.equal(document.querySelectorAll('.gift-glint').length, 12);
  assert.deepEqual(visibleLayers(document), [1, 2, 3, 4, 5]);
  assert.deepEqual(visibleStages(document, '.cabinet-glow-layer'), [1, 2, 3, 4]);
  const motion = document.querySelector('#motion-toggle');
  motion.checked = false;
  motion.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  assert.equal(document.querySelector('#scene').dataset.motion, 'off');
  document.querySelector('[data-stage-button="0"]').click();
  assert.deepEqual(visibleStages(document, '.cabinet-glow-layer'), []);
  assert.equal(document.querySelectorAll('.gift-aura').length, 8);
  assert.equal(document.querySelectorAll('.gift-glint').length, 12);
  assert.ok([...document.querySelectorAll('.gift-glint, .gift-aura')].every(effect => !effect.hasAttribute('data-visible')));
  dom.window.close();
});
