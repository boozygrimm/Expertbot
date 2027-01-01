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
const html = read('./app.html').replace(/__BUILD__/g, '999');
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

// JSDOM не считает layout: задаём размер окна сцены руками, иначе «вписать» = 0 px.
const sceneBox = window.document.getElementById('scaler');
Object.defineProperty(sceneBox, 'clientWidth', { value: 360 });
Object.defineProperty(sceneBox, 'clientHeight', { value: 640 });

const fail = message => { console.error('✗ ' + message); process.exitCode = 1; };
const ok = message => console.log('✓ ' + message);
const tick = (ms = 30) => new Promise(resolve => setTimeout(resolve, ms));

async function waitForSave(win) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const saved = JSON.parse(win.localStorage.getItem('picnicPlacementV10'));
    if (saved?.v === 2 && saved.t > 0 && saved.items?.length === 23) return;
    await tick();
  }
  throw new Error('Нет сохранения v2 с отметкой времени и 23 предметами за 5 с');
}

window.eval(defaults);
window.eval(app);
await waitForSave(window);

const doc = window.document;
const cards = [...doc.querySelectorAll('#items .item')];

if (cards.length === 23) ok('сцена построила 23 слоя');
else fail(`ожидалось 23 слоя, получилось ${cards.length}`);

// Анимация не должна переписывать владельческую расстановку: порядок, координаты,
// размеры и sy сверяются с исходником до любых последующих действий в тесте.
const layoutSignature = items => items.map(it => [it.id, it.x, it.y, it.w, it.sy || 1, !!it.flip]);
const initialLayout = layoutSignature(window.PICNIC_DEFAULTS);
const domLayout = cards.map(card => {
  const it = window.PICNIC_DEFAULTS.find(item => item.id === card.dataset.id);
  return it ? [it.id, parseFloat(card.style.left), parseFloat(card.style.top), parseFloat(card.style.width),
    parseFloat(/scaleY\(([-\d.]+)\)/.exec(card.querySelector('img').style.transform)?.[1]) || 1, /scaleX\(-1\)/.test(card.querySelector('img').style.transform)] : null;
});
if (JSON.stringify(domLayout) === JSON.stringify(initialLayout)) {
  ok('анимационные слои не изменили порядок и геометрию 23 предметов');
} else {
  fail('порядок или геометрия предметов отличается от placements_default.js');
}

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

// Сейв в формате v2: { v, t, items } — массив предметов плюс отметка времени.
const readItems = (win = window) => {
  const raw = win.localStorage.getItem('picnicPlacementV10');
  if (!raw) return null;
  const data = JSON.parse(raw);
  const items = Array.isArray(data) ? data : data && data.items;
  return Array.isArray(items) ? items : null;
};

const saved = window.localStorage.getItem('picnicPlacementV10');
const savedItems = readItems();
const savedObj = saved ? JSON.parse(saved) : null;
if (savedItems && savedItems.length === 23) ok('расстановка сохранена в localStorage');
else fail('расстановка не сохранилась в localStorage');
if (savedObj && savedObj.v === 2 && typeof savedObj.t === 'number' && savedObj.t > 0) {
  ok('в сейве есть версия формата и отметка времени');
} else {
  fail('сейв без отметки времени — непонятно, какая копия свежее');
}
// Свежий адрес не должен выглядеть как «сейв владельца»: стартовая расстановка — не её сейв.
const saveState = doc.getElementById('saveState');
if (saveState && /стартовая/.test(saveState.textContent)) {
  ok('на чистом адресе индикатор честно пишет «' + saveState.textContent + '»');
} else {
  fail('на чистом адресе индикатор врёт о сейве: «' + (saveState && saveState.textContent) + '»');
}

// Анимация рукомойника: отдельный слой поверх спрайта, галочка его снимает и возвращает
const animLayer = doc.querySelector('#items .item[data-id="washbasin"] .wa-layer');
const animParts = animLayer ? animLayer.children.length : 0;
if (animLayer && animParts === 8) {
  ok('слой анимации рукомойника собран (8 элементов: капли, рябь, руны, блик)');
} else {
  fail(`слоя анимации нет или он неполный: элементов ${animParts}`);
}
const spriteVar = animLayer && animLayer.style.getPropertyValue('--wa-sprite');
if (spriteVar && spriteVar.includes('washbasin.webp?v=29')) {
  ok('анимация берёт свечение из того же спрайта с версией кэша');
} else {
  fail(`в анимации неверный спрайт: «${spriteVar}»`);
}
const chkAnim = doc.getElementById('chkAnim');
chkAnim.checked = false;
chkAnim.dispatchEvent(new window.Event('change', { bubbles: true }));
await tick(60);
if (!doc.querySelector('.wa-layer') && doc.documentElement.dataset.picnicAnim === 'off') {
  ok('галочка «Анимации» снимает слой и запоминает выбор');
} else {
  fail('галочка «Анимации» не отключила слой');
}
chkAnim.checked = true;
chkAnim.dispatchEvent(new window.Event('change', { bubbles: true }));
await tick(60);
if (doc.querySelector('#items .item[data-id="washbasin"] .wa-layer')) ok('галочка возвращает слой обратно');
else fail('слой не вернулся после включения галочки');

// «Крупно» (F): предмет в центре кадра на 300 % — чтобы разглядывать анимацию
const listWash = [...doc.querySelectorAll('#list li')].find(li => li.textContent.includes('Рукомойник'));
listWash.click();
await tick(60);
doc.getElementById('btnFocus').click();
await tick(120);
const stageSize = { w: 360, h: 640 };        // размеры сцены заданы фейково, как выше
const m = /translate\(([-\d.]+)px, ([-\d.]+)px\) scale\(([-\d.]+)\)/.exec(doc.getElementById('world').style.transform);
const washEl = doc.querySelector('#items .item[data-id="washbasin"]');
const wRect = { x: parseFloat(washEl.style.left), y: parseFloat(washEl.style.top), w: parseFloat(washEl.style.width) };
const ash = 1;                                // у фейковых картинок пропорция 1:1
const centerX = parseFloat(m[1]) + (wRect.x + wRect.w / 2) * parseFloat(m[3]);
const centerY = parseFloat(m[2]) + (wRect.y + (wRect.w * ash) / 2) * parseFloat(m[3]);
const label = doc.getElementById('zoomLabel').textContent;
const zoomValue = parseInt(label, 10);
if (zoomValue >= 300 && Math.abs(centerX - stageSize.w / 2) < 1 && Math.abs(centerY - stageSize.h / 2) < 1) {
  ok(`«Крупно» ставит предмет в центр кадра (${label}, центр ${centerX.toFixed(0)}×${centerY.toFixed(0)})`);
} else {
  fail(`«Крупно» не сработало: ${label}, центр ${centerX.toFixed(0)}×${centerY.toFixed(0)}`);
}
doc.getElementById('btnZoomFit').click();
await tick(60);

// Переворот и отмена
const flipBtn = doc.getElementById('btnFlip');
const undoBtn = doc.getElementById('btnUndo');
const selectedId = savedItems[0].id;
cards[0].dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true, clientX: 10, clientY: 10 }));
window.dispatchEvent(new window.MouseEvent('pointerup', { bubbles: true }));
await tick();
flipBtn.click();
await tick(300);
const flipped = readItems().find(i => i.id === selectedId);
if (flipped && flipped.flip === !window.PICNIC_DEFAULTS[0].flip) ok('переворот применился');
else fail('переворот не применился');
if (/сохранено в браузере/.test(doc.getElementById('saveState').textContent)) {
  ok('после правки индикатор перешёл на «' + doc.getElementById('saveState').textContent + '»');
} else {
  fail('после правки индикатор не показал сохранение');
}
if (!undoBtn.disabled) ok('кнопка отмены активна');
else fail('кнопка отмены осталась заблокированной');
undoBtn.click();
await tick(300);
const back = readItems().find(i => i.id === selectedId);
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

// Зум и панорама общей картинки
const zoomLabel = doc.getElementById('zoomLabel');
const scene = doc.getElementById('scaler');
const transformOf = () => doc.getElementById('world').style.transform;

if (zoomLabel.textContent === '100%') ok('масштаб стартует с 100 %');
else fail(`стартовый масштаб «${zoomLabel.textContent}»`);

const beforeZoom = transformOf();
doc.getElementById('btnZoomIn').click();
await tick();
if (zoomLabel.textContent === '130%') ok('кнопка «+» увеличивает картинку до 130 %');
else fail(`после «+» масштаб «${zoomLabel.textContent}»`);
if (transformOf() !== beforeZoom && /scale/.test(transformOf())) ok('сцена получила transform с масштабом');
else fail('transform сцены не изменился при зуме');

doc.getElementById('btnZoomOut').click();
await tick();
if (zoomLabel.textContent === '100%') ok('кнопка «−» возвращает 100 %');
else fail(`после «−» масштаб «${zoomLabel.textContent}»`);

scene.dispatchEvent(new window.WheelEvent('wheel', { deltaY: -100, clientX: 40, clientY: 60, bubbles: true, cancelable: true }));
await tick();
if (zoomLabel.textContent === '130%') ok('колесо увеличивает картинку');
else fail(`после колеса масштаб «${zoomLabel.textContent}»`);

doc.getElementById('btnZoomFit').click();
await tick();
if (zoomLabel.textContent === '100%' && transformOf() === beforeZoom) ok('«⤢» возвращает исходный кадр');
else fail('«⤢» не вернул исходный кадр');

// При зуме 100 % панорамировать нечего: пустое место не сдвигает картинку
scene.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true, clientX: 10, clientY: 10 }));
window.dispatchEvent(new window.MouseEvent('pointermove', { bubbles: true, clientX: 120, clientY: 90 }));
window.dispatchEvent(new window.MouseEvent('pointerup', { bubbles: true }));
await tick();
if (transformOf() === beforeZoom) ok('на 100 % панорама не уводит картинку из кадра');
else fail('панорама сдвинула картинку на 100 %');

// Предмет тянется и при зуме (вид при этом не едет)
doc.getElementById('btnZoomIn').click();
await tick();
const dragId = window.PICNIC_DEFAULTS[0].id;
const card = doc.querySelector(`#items .item[data-id="${dragId}"]`);
const posBefore = readItems().find(i => i.id === dragId).x;
const transformBeforeDrag = transformOf();
card.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true, clientX: 20, clientY: 20 }));
window.dispatchEvent(new window.MouseEvent('pointermove', { bubbles: true, clientX: 44, clientY: 20 }));
window.dispatchEvent(new window.MouseEvent('pointerup', { bubbles: true }));
await tick(300);
const posAfter = readItems().find(i => i.id === dragId).x;
if (posAfter !== posBefore) ok(`предмет тянется при зуме (x ${posBefore} → ${Math.round(posAfter)})`);
else fail('при зуме предмет не сдвинулся');
if (transformOf() === transformBeforeDrag) ok('перетаскивание предмета не сдвигает камеру');
else fail('перетаскивание предмета задело панораму');

// Скрытый предмет исчезает из сцены, но остаётся в списке
cards[0].dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true, clientX: 10, clientY: 10 }));
window.dispatchEvent(new window.MouseEvent('pointerup', { bubbles: true }));
doc.getElementById('btnHide').click();
await tick();
const hiddenCard = doc.querySelector(`#items .item[data-id="${selectedId}"]`);
if (hiddenCard && hiddenCard.hidden) ok('«спрятать» убирает предмет со сцены');
else fail('«спрятать» не сработал');

// «⬇ Стартовая»: кнопка обязана либо скачать файл, либо честно сказать об ошибке,
// но не падать молча (в JSDOM файлы не качаются — значит ждём тост).
doc.getElementById('btnDefaults').click();
await tick(60);
const defaultsToast = doc.getElementById('toast');
if (defaultsToast.classList.contains('show') && defaultsToast.textContent) {
  ok('выгрузка стартовой расстановки отвечает: ' + defaultsToast.textContent.slice(0, 60) + '…');
} else {
  fail('кнопка «⬇ Стартовая» промолчала');
}

// Перезагрузка страницы: сейв (в том числе старый формат — простой массив)
// обязан подхватиться, а не замениться стартовой расстановкой.
const dom2 = new JSDOM(html, { url: 'http://localhost:8000/', pretendToBeVisual: true, runScripts: 'outside-only' });
const w2 = dom2.window;
w2.Image = window.Image;
w2.HTMLCanvasElement.prototype.getContext = () => null;
for (const id of ['scaler']) {
  Object.defineProperty(w2.document.getElementById(id), 'clientWidth', { value: 360 });
  Object.defineProperty(w2.document.getElementById(id), 'clientHeight', { value: 640 });
}
const legacy = window.PICNIC_DEFAULTS.map(it => ({ ...it }));
const probe = legacy.find(it => it.id === 'washbasin');
probe.x = 222;                                   // метка «правка владельца»
w2.localStorage.setItem('picnicPlacementV10', JSON.stringify(legacy));  // формат до v2
w2.eval(defaults);
w2.eval(app);
await waitForSave(w2);
const reopened = w2.localStorage.getItem('picnicPlacementV10');
const reopenedX = JSON.parse(reopened).items.find(it => it.id === 'washbasin').x;
if (reopenedX === 222) ok('после перезагрузки подхватилась сохранённая расстановка (старый формат)');
else fail(`после перезагрузки x рукомойника ${reopenedX} вместо 222 — сейв потерялся`);
const state2 = w2.document.getElementById('saveState');
if (state2 && /сохранено в браузере/.test(state2.textContent)) {
  ok('индикатор подтверждает: сейв из браузера (' + state2.textContent + ')');
} else {
  fail('после перезагрузки индикатор не увидел сейв');
}

// Копия расстановки: главное — текст, а не файл (в превью скачивание блокируется)
const panel = doc.getElementById('jsonPanel');
doc.getElementById('btnJson').click();
await tick(80);
const shown = doc.getElementById('jsonOut').value;
let parsedOut = null;
try { parsedOut = JSON.parse(shown); } catch (e) { parsedOut = null; }
if (!panel.hidden && Array.isArray(parsedOut) && parsedOut.length === 23) {
  ok(`«⬇ JSON» открывает панель с расстановкой текстом (${shown.length} символов, 23 предмета)`);
} else {
  fail(`панель копии не открылась или текст пустой: hidden=${panel.hidden}, предметов=${parsedOut && parsedOut.length}`);
}
doc.getElementById('btnCopyJson').click();
await tick(120);
const copyToast = doc.getElementById('toast').textContent;
if (/буфер|Ctrl\+C/.test(copyToast)) ok(`копирование честно отвечает: ${copyToast.slice(0, 60)}…`);
else fail(`копирование соврало или промолчало: «${copyToast}»`);

// Вставка текстом возвращает расстановку (это путь, когда файл скачать не дают)
const pasted = JSON.parse(shown);
const moved = pasted.find(it => it.id === 'washbasin');
moved.x = Math.round(moved.x) + 9;
doc.getElementById('jsonIn').value = JSON.stringify(pasted);
doc.getElementById('btnApplyJson').click();
await tick(300);
const movedSel = doc.querySelector('#items .item[data-id="washbasin"]');
const movedLeft = movedSel ? parseFloat(movedSel.style.left) : NaN;
if (panel.hidden && Math.abs(movedLeft - (Math.round(pasted.find(it => it.id === 'washbasin').x))) < 0.01) {
  ok(`вставленный текст применяется: рукомойник встал на x=${movedLeft}, панель закрылась`);
} else {
  fail(`вставка не применилась: hidden=${panel.hidden}, x=${movedLeft}`);
}

// Мангал получает свой анимационный слой (огонь, угли, искры, дым)
const standWrap = doc.querySelector('#items .item[data-id="stand"]');
const mgLayer = standWrap && standWrap.querySelector('.mg-layer');
if (mgLayer) {
  const counts = {
    embers: mgLayer.querySelectorAll('.mg-ember').length,
    flames: mgLayer.querySelectorAll('.mg-flame').length,
    sparks: mgLayer.querySelectorAll('.mg-spark').length,
    sparkGlow: mgLayer.querySelectorAll('.mg-spark').length,
  };
  if (counts.embers === 12 && counts.flames === 4 && counts.sparks === 10) {
    ok(`мангал: слой огня собран (${counts.embers} углей, ${counts.flames} языка, ${counts.sparks} искр)`);
  } else {
    fail(`мангал: в слое не тот состав — ${JSON.stringify(counts)}`);
  }
} else {
  fail('мангал: анимационный слой не создан (анимации включены)');
}
// Тент: свет и тени от мангала; гамак: свет и тени на ткани без движения формы
const cnLayer = doc.querySelector('#items .item[data-id="canopy"] .wa-layer');
if (cnLayer && cnLayer.querySelectorAll('.cn-fire').length === 1
    && cnLayer.querySelectorAll('.cn-flicker').length === 1
    && cnLayer.querySelectorAll('.cn-shade').length === 2
    && cnLayer.querySelectorAll('.cn-rim').length === 1) {
  ok('тент: свет от мангала собран (отсвет, мерцание, 2 тени, кромка)');
} else {
  fail('тент: слой света от мангала не создан или не тот состав');
}
const hamLayer = doc.querySelector('#items .item[data-id="hammock"] .hm-layer');
const hamImg = doc.querySelector('#items .item[data-id="hammock"] img');
if (hamLayer && hamLayer.querySelectorAll('.hm-light').length === 1
    && hamLayer.querySelectorAll('.hm-shade').length === 2
    && hamLayer.querySelectorAll('.hm-rim').length === 1) {
  ok('гамак: свет и 2 тени на ткани собраны');
} else {
  fail('гамак: световой слой не создан или не тот состав');
}
if (!hamImg.classList.contains('hm-sway')) ok('гамак: покачивание формы убрано');
else fail('гамак: старое покачивание формы всё ещё подключено');
if (!doc.querySelector('#items .item[data-id="canopy"] .hm-layer')) {
  ok('свет гамака не протёк на тент');
} else {
  fail('свет гамака протёк на тент');
}

// Ветряк: опора, неподвижная ступица и вращающиеся лопасти — разные слои.
const fanWrap = doc.querySelector('#items .item[data-id="fan"]');
const fanImg = fanWrap && fanWrap.querySelector('img');
const fanLayer = fanWrap && fanWrap.querySelector('.fan-layer');
const fanRotor = fanLayer && fanLayer.querySelector('.fan-rotor');
const fanHub = fanLayer && fanLayer.querySelector('.fan-hub');
const fanStage = fanLayer && fanLayer.querySelector('.fan-stage');
const fanTilt = fanLayer && fanLayer.querySelector('.fan-tilt');
if (fanLayer && fanRotor && fanHub && fanImg && /fan_tower\.webp/.test(fanImg.getAttribute('src'))
    && /fan_blades\.webp/.test(fanLayer.style.getPropertyValue('--wa-sprite'))
    && /fan_hub\.webp/.test(fanHub.getAttribute('src'))
    && fanHub.parentElement === fanRotor.parentElement
    && fanHub.parentElement === fanTilt
    && fanLayer.style.transform === fanImg.style.transform) {
  ok('ветряк: опора и ступица статичны, лопасти в отдельном слое с тем же flip/sy');
} else {
  fail('ветряк: неверные базовый спрайт, ступица или слои лопастей');
}

// JSDOM не считает CSS layout, но inline-метрики stage должны пересчитываться
// от ширины предмета: иначе перспектива останется привязанной к старому размеру.
const fanDefault = window.PICNIC_DEFAULTS.find(it => it.id === 'fan');
const fanScale = fanDefault.w / 476;
const expectedStageSize = 680 * fanScale;
const expectedStageLeft = 200 * fanScale - expectedStageSize / 2;
const expectedStageTop = 350 * fanScale - expectedStageSize / 2;
const metric = (actual, expected) => Math.abs(parseFloat(actual) - expected) < 0.02;
if (fanStage && metric(fanStage.style.width, expectedStageSize)
    && metric(fanStage.style.height, expectedStageSize)
    && metric(fanStage.style.left, expectedStageLeft)
    && metric(fanStage.style.top, expectedStageTop)
    && metric(fanLayer.style.getPropertyValue('--fan-perspective'), 1800 * fanScale)) {
  ok('ветряк: stage и перспектива пересчитаны от ширины предмета');
} else {
  fail('ветряк: stage или перспектива не совпадают с масштабом предмета');
}

// CSS не загружается в JSDOM, поэтому отдельно проверяем наличие 3D-правил;
// их фактический визуальный результат проверяется в Chromium.
const fanCss = read('./fan_anim.css');
if (/transform:\s*rotateY\(/.test(fanCss) && /@keyframes\s+fan-rotor-spin/.test(fanCss)
    && /rotateZ\(360deg\)/.test(fanCss) && /\.fan-hub\s*\{/.test(fanCss)) {
  ok('ветряк: подключены наклон плоскости, rotateZ и отдельный слой ступицы');
} else {
  fail('ветряк: отсутствуют 3D-правила или отдельный слой ступицы');
}

// Солнце: качание на отдельной обёртке, не затирающей transform картинки;
// свечение и ореол живут в общем анимационном слое.
const sunWrap = doc.querySelector('#items .item[data-id="sun"]');
const sunImg = sunWrap && sunWrap.querySelector('img');
const sunMotion = sunWrap && sunWrap.querySelector('.sun-motion');
const sunLayer = sunWrap && sunWrap.querySelector('.sun-layer');
if (sunMotion && sunLayer && sunImg && sunMotion.classList.contains('sun-animated')
    && sunImg.parentElement === sunMotion && sunLayer.querySelectorAll('.sun-glow').length === 1
    && sunLayer.querySelectorAll('.sun-halo').length === 1
    && sunLayer.style.transform === sunImg.style.transform) {
  ok('солнце: качание на обёртке, пульсация и ореол не перезаписывают flip/sy');
} else {
  fail('солнце: не создана обёртка качания или слой свечения');
}

{
  const t = doc.getElementById('chkAnim');
  t.checked = false; t.dispatchEvent(new window.Event('change', { bubbles: true }));
  await tick(80);
  const off = !doc.querySelector('#items .item[data-id="canopy"] .wa-layer')
    && !doc.querySelector('#items .item[data-id="hammock"] .hm-layer')
    && !doc.querySelector('#items .item[data-id="fan"] .fan-layer')
    && !doc.querySelector('#items .item[data-id="fan"] .fan-hub')
    && !doc.querySelector('#items .item[data-id="sun"] .sun-layer')
    && /fan\.webp/.test(doc.querySelector('#items .item[data-id="fan"] img').getAttribute('src'))
    && !doc.querySelector('#items .item[data-id="sun"] .sun-motion').classList.contains('sun-animated');
  t.checked = true; t.dispatchEvent(new window.Event('change', { bubbles: true }));
  await tick(80);
  const on = !!doc.querySelector('#items .item[data-id="canopy"] .wa-layer')
    && !!doc.querySelector('#items .item[data-id="hammock"] .hm-layer')
    && !!doc.querySelector('#items .item[data-id="fan"] .fan-layer')
    && !!doc.querySelector('#items .item[data-id="fan"] .fan-hub')
    && !!doc.querySelector('#items .item[data-id="sun"] .sun-layer')
    && doc.querySelector('#items .item[data-id="sun"] .sun-motion').classList.contains('sun-animated');
  if (off && on) ok('тумблер «анимации» снимает и возвращает свет, тени, лопасти и солнце');
  else fail(`тумблер анимаций не сработал для всех предметов (снято ${off}, вернулось ${on})`);
}

// Дымник: своя анимация — дым из верхней трубы, жар и блики (старый дым из-под кромки снят)
const hoodNow = doc.querySelector('#items .item[data-id="smoke_cap"] .hd-layer');
if (!hoodNow) fail('дымник: слой анимации не создан');
else {
  const smokeN = hoodNow.querySelectorAll('.hd-smoke').length;
  const heatN = hoodNow.querySelectorAll('.hd-heat').length;
  const gleamN = hoodNow.querySelectorAll('.hd-gleam').length;
  if (smokeN === 5 && heatN === 1 && gleamN === 2) {
    ok(`дымник: дым из трубы и блики собраны (${smokeN} струйки, ${heatN} жар, ${gleamN} блика)`);
  } else {
    fail(`дымник: не тот состав слоя (${smokeN}/${heatN}/${gleamN})`);
  }
  if (!hoodNow.querySelector('.mg-smoke') && !hoodNow.classList.contains('hs-layer')) {
    ok('дымник: забракованный дым из-под кромки не вернулся');
  } else {
    fail('дымник: снова появился дым из-под кромки');
  }
}

// Огненный мох: тлеющие искры и слабое свечение подложки по выбору владельца
const mossWrap = doc.querySelector('#items .item[data-id="moss"]');
const mossImg = mossWrap && mossWrap.querySelector('img');
const mossLayer = mossWrap && mossWrap.querySelector('.ms-layer');
if (!mossLayer) fail('мох: слой анимации не создан');
else {
  const mossSparks = mossLayer.querySelectorAll('.ms-spark').length;
  const mossGlow = mossLayer.querySelectorAll('.ms-glow').length;
  if (mossSparks === 4 && mossGlow === 1 && mossImg
      && mossLayer.style.transform === mossImg.style.transform) {
    ok(`мох: тлеющие искры собраны (${mossSparks} искры, ${mossGlow} свечение подложки, transform как у спрайта)`);
  } else {
    fail(`мох: не тот состав слоя (${mossSparks}/${mossGlow}) или transform не повторяет спрайт`);
  }
}
// CSS не загружается в JSDOM, поэтому отдельно проверяем наличие правил искр
const mossCss = read('./moss_anim.css');
if (/\.ms-layer\s*\{[^}]*overflow:\s*visible/.test(mossCss)
    && /@keyframes\s+ms-spark/.test(mossCss) && /\.ms-glow\s*\{/.test(mossCss)) {
  ok('мох: искры уходят выше рамки спрайта, свечение подложки подключено');
} else {
  fail('мох: в moss_anim.css нет overflow visible / keyframes искр / свечения');
}
{
  const t = doc.getElementById('chkAnim');
  t.checked = false; t.dispatchEvent(new window.Event('change', { bubbles: true }));
  await tick(80);
  const mossOff = !doc.querySelector('#items .item[data-id="moss"] .ms-layer');
  t.checked = true; t.dispatchEvent(new window.Event('change', { bubbles: true }));
  await tick(80);
  const mossOn = !!doc.querySelector('#items .item[data-id="moss"] .ms-layer');
  if (mossOff && mossOn) ok('мох: тумблер «анимации» снимает и возвращает слой тления');
  else fail(`мох: тумблер не сработал (выкл: ${!mossOff}, вкл: ${mossOn})`);
}

// Остальные предметы сцены: у каждого свой слой по решению владельца
{
  const specs = [
    ['kettle', '.it-steam', 3],
    ['icebox', '.it-frost', 1],
    ['bucket', '.it-ember', 2],
    ['bellows', '.it-sweep', 1],
    ['grate', '.it-ember', 2],
    ['skewers', '.it-halo', 1],
    ['pile', '.it-ember', 5],
    ['table', '.it-ember', 1],
    ['backchair', '.it-wave', 1], ['frontchair', '.it-wave', 1],
    ['jar', '.it-ember', 1], ['jar', '.it-flash', 7],
    ['jug', '.it-ember', 1], ['jug', '.it-flash', 7],
    ['bidon', '.it-sweep', 1],
    ['crate', '.it-ember', 3], ['crate', '.it-flash', 6],
    ['stones', '.it-ember', 1],
  ];
  const bad = [];
  for (const [id, sel, n] of specs) {
    const c = doc.querySelectorAll(`#items .item[data-id="${id}"] ${sel}`).length;
    if (c !== n) bad.push(`${id} ${sel}: ${c}/${n}`);
  }
  if (!bad.length) ok('остальные предметы: слои анимаций собраны у всех по финальным составам (принято владельцем)');
  else fail(`остальные предметы: не тот состав — ${bad.join('; ')}`);
  const itemsCss = read('./items_anim.css');
  if (/\.it-steam\s*\{/.test(itemsCss) && /@keyframes\s+it-wave/.test(itemsCss)
      && /\.it-wave\s*\{[^}]*mask-image/.test(itemsCss)) {
    ok('остальные предметы: приёмы items_anim.css подключены (пар, блики, мерцание, волна с маской)');
  } else {
    fail('остальные предметы: в items_anim.css нет ключевых правил');
  }
  const t = doc.getElementById('chkAnim');
  t.checked = false; t.dispatchEvent(new window.Event('change', { bubbles: true }));
  await tick(80);
  const layersOff = !doc.querySelector('#items .item[data-id="kettle"] .it-layer')
    && !doc.querySelector('#items .item[data-id="stones"] .it-layer');
  t.checked = true; t.dispatchEvent(new window.Event('change', { bubbles: true }));
  await tick(80);
  const layersOn = !!doc.querySelector('#items .item[data-id="kettle"] .it-layer')
    && !!doc.querySelector('#items .item[data-id="stones"] .it-layer');
  if (layersOff && layersOn) ok('остальные предметы: тумблер «анимации» снимает и возвращает слои');
  else fail(`остальные предметы: тумблер не сработал (выкл: ${!layersOff}, вкл: ${layersOn})`);
}

// выключили анимации — слой уходит, включили — возвращается
const mgAnimToggle = doc.getElementById('chkAnim');
mgAnimToggle.checked = false;
mgAnimToggle.dispatchEvent(new window.Event('change', { bubbles: true }));
await tick(80);
const mLayerOff = doc.querySelector('#items .item[data-id="stand"] .mg-layer');
mgAnimToggle.checked = true;
mgAnimToggle.dispatchEvent(new window.Event('change', { bubbles: true }));
await tick(80);
const mLayerOn = doc.querySelector('#items .item[data-id="stand"] .mg-layer');
if (!mLayerOff && mLayerOn) ok('мангал: тумблер «анимации» снимает и возвращает слой огня');
else fail(`мангал: тумблер не сработал (выкл: ${!!mLayerOff}, вкл: ${!!mLayerOn})`);
// рукомойник при этом не потерял свою анимацию
const waLayer = doc.querySelector('#items .item[data-id="washbasin"] .wa-layer');
if (waLayer && !waLayer.classList.contains('mg-layer')) ok('рукомойник: своя анимация на месте и не смешалась с мангалом');
else fail('рукомойник: слой анимации пропал после появления мангала');

// Щелчок по заднику снимает жёлтое выделение
const rowsForDeselect = [...doc.querySelectorAll('#list li')];
rowsForDeselect[2].click();
await tick(60);
const selectedBefore = doc.getElementById('selName').textContent;
const stage = doc.getElementById('world');
stage.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true, clientX: 5, clientY: 5 }));
window.dispatchEvent(new window.MouseEvent('pointerup', { bubbles: true, clientX: 5, clientY: 5 }));
await tick(80);
const selectedAfter = doc.getElementById('selName').textContent;
if (selectedBefore !== '— ничего не выбрано' && selectedAfter === '— ничего не выбрано') {
  ok('щелчок по заднику снимает выделение (' + selectedBefore + ' -> ничего)');
} else {
  fail(`щелчок по заднику не снял выделение: было «${selectedBefore}», стало «${selectedAfter}»`);
}

// Перетаскивание строки списка меняет порядок слоёв
const rows = [...doc.querySelectorAll('#list li')];
const draggedId = rows[1].dataset.id;
const draggedName = rows[1].querySelector('.nm').textContent;
const orderBefore = [...doc.querySelectorAll('#list li')].map(li => li.dataset.id);
rows[1].dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true, clientX: 20, clientY: 40 }));
window.dispatchEvent(new window.MouseEvent('pointermove', { bubbles: true, clientX: 20, clientY: 90 }));
window.dispatchEvent(new window.MouseEvent('pointerup', { bubbles: true, clientX: 20, clientY: 90 }));
await tick(120);
const orderAfter = [...doc.querySelectorAll('#list li')].map(li => li.dataset.id);
const sceneOrder = [...doc.querySelectorAll('#items .item')].map(el => el.dataset.id);
if (orderBefore.join() !== orderAfter.join() && orderAfter[orderAfter.length - 1] === draggedId
    && sceneOrder[0] === draggedId) {
  ok(`перетаскивание в списке меняет слои: «${draggedName}» ушёл вниз списка и в самый низ сцены`);
} else {
  fail(`перетаскивание не переставило слои: было ${orderBefore.slice(0, 3).join('/')}…, стало ${orderAfter.slice(0, 3).join('/')}…, сцена ${sceneOrder.slice(0, 3).join('/')}`);
}
// И обратно: отмена возвращает прежний порядок
doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
await tick(120);
const orderUndo = [...doc.querySelectorAll('#list li')].map(li => li.dataset.id);
if (orderUndo.join() === orderBefore.join()) ok('отмена возвращает порядок слоёв после перетаскивания');
else fail('отмена не вернула порядок слоёв');

if (!process.exitCode) console.log('\nДымовой прогон пройден.');
