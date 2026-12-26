/* Дымовой прогон инструмента расстановки в JSDOM: проверяет, что страница
   реально поднимается, строит 23 предмета, сохраняет сейв, отменяет действия
   и честно сообщает об ошибке, когда canvas недоступен.

   Запуск (jsdom берётся из miniapp_preview/node_modules):
     node smoke_dom.mjs
*/
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../../../../miniapp_preview/package.json', import.meta.url));
const { JSDOM } = require('jsdom');

const read = name => readFileSync(new URL(name, import.meta.url), 'utf8');
const html = read('./index.html');
const defaults = read('./assets/placements_default.js');
const app = read('./app.js');

const dom = new JSDOM(html, { url: 'http://localhost:8000/', pretendToBeVisual: true, runScripts: 'outside-only' });
const { window } = dom;

// Картинки: JSDOM их не грузит, подменяем на мгновенные с фиктивной пропорцией.
window.Image = class FakeImage {
  constructor() { this.naturalWidth = 0; this.naturalHeight = 0; this.onload = null; this.onerror = null; this._src = ''; }
  set src(value) {
    this._src = value;
    this.naturalWidth = 100;
    this.naturalHeight = 100;
    setTimeout(() => { if (this.onload) this.onload(); }, 0);
  }
  get src() { return this._src; }
};
window.HTMLCanvasElement.prototype.getContext = () => null;  // как в JSDOM без canvas-пакета

const fail = message => { console.error('✗ ' + message); process.exitCode = 1; };
const ok = message => console.log('✓ ' + message);
const tick = (ms = 30) => new Promise(resolve => setTimeout(resolve, ms));

window.eval(defaults);
window.eval(app);
await tick(300);  // отложенное сохранение в localStorage — 200 мс

const doc = window.document;
const cards = [...doc.querySelectorAll('#items .item')];

if (cards.length === 23) ok('сцена построила 23 слоя');
else fail(`ожидалось 23 слоя, получилось ${cards.length}`);

const first = window.PICNIC_DEFAULTS[0];
const firstCard = cards[0];
if (firstCard && firstCard.style.left === first.x + 'px' && firstCard.style.top === first.y + 'px') {
  ok('координаты слоя совпадают с расстановкой');
} else {
  fail(`слой «${first && first.id}»: left=${firstCard && firstCard.style.left}, ожидалось ${first.x}px`);
}

const listRows = doc.querySelectorAll('#list li').length;
if (listRows === 23) ok('список предметов заполнен');
else fail(`в списке ${listRows} строк вместо 23`);

const saved = window.localStorage.getItem('picnicPlacementV10');
if (saved && JSON.parse(saved).length === 23) ok('расстановка сохранена в localStorage');
else fail('расстановка не сохранилась в localStorage');

// Переворот и отмена
const flipBtn = doc.getElementById('btnFlip');
const undoBtn = doc.getElementById('btnUndo');
const selectedId = window.localStorage.getItem('picnicPlacementV10') && JSON.parse(saved)[0].id;
cards[0].dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true, clientX: 10, clientY: 10 }));
window.dispatchEvent(new window.MouseEvent('pointerup', { bubbles: true }));
await tick();
flipBtn.click();
await tick(300);
const flipped = JSON.parse(window.localStorage.getItem('picnicPlacementV10')).find(i => i.id === selectedId);
if (flipped && flipped.flip === !window.PICNIC_DEFAULTS[0].flip) ok('переворот применился');
else fail('переворот не применился');
if (!undoBtn.disabled) ok('кнопка отмены активна');
else fail('кнопка отмены осталась заблокированной');
undoBtn.click();
await tick(300);
const back = JSON.parse(window.localStorage.getItem('picnicPlacementV10')).find(i => i.id === selectedId);
if (back && back.flip === window.PICNIC_DEFAULTS[0].flip) ok('отмена вернула прежний вид');
else fail('отмена не сработала');

// Экспорт PNG без canvas обязан сказать об ошибке, а не молчать
doc.getElementById('btnPng').click();
await tick(60);
const toast = doc.getElementById('toast');
if (toast.classList.contains('show') && toast.classList.contains('error')) {
  ok('экспорт PNG сообщает об ошибке: ' + toast.textContent);
} else {
  fail('экспорт PNG промолчал при недоступном canvas');
}

// Скрытый предмет исчезает из сцены, но остаётся в списке
cards[0].dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true, clientX: 10, clientY: 10 }));
window.dispatchEvent(new window.MouseEvent('pointerup', { bubbles: true }));
doc.getElementById('btnHide').click();
await tick();
const hiddenCard = doc.querySelector(`#items .item[data-id="${selectedId}"]`);
if (hiddenCard && hiddenCard.hidden) ok('«спрятать» убирает предмет со сцены');
else fail('«спрятать» не сработал');

if (!process.exitCode) console.log('\nДымовой прогон пройден.');
