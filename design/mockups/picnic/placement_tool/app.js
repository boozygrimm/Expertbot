/* Инструмент расстановки «Пикник в ангаре» — сцена 768×1376.
   Мир рисуется в мировых пикселях, на экран масштабируется transform'ом.
   Правила геометрии: точка (x, y) — верхний левый угол ПРЯМОУГОЛЬНИКА предмета;
   высота выводится из пропорций спрайта и процента высоты (sy), "низ" предмета —
   это y + высота картинки. Так же считается экспорт PNG, поэтому картинка
   совпадает со сценой. */
(() => {
  'use strict';

  const WORLD_W = 768, WORLD_H = 1376;
  // Версия СПРАЙТОВ. Поднимать только когда менялись файлы в assets/;
  // один изменённый файл можно пометить точечно в ASSET_V, чтобы телефон
  // не перекачивал все 22 картинки. Версия самой страницы (?v= у app.js и
  // style.css в index.html) живёт отдельно и поднимается при правке кода.
  const ASSET_VERSION = 26;
  const ASSET_V = {
    // 'pile.webp': 27,
    'washbasin.webp': 29,   // осветлён (гамма 0.73, gain 1.25) + убраны нарисованные капли в воздухе
    'hammock_poles.webp': 31, // гамак с двумя столбами «как у навеса» (имя файла новое — так кэш не спорит)
    'canopy.webp': 28,      // навес перегенерирован: три опоры, как в концепте (v6)
    'fan.webp': 28,         // статичный черновик с тем же artwork, что в живой сцене
    'fan_tower.webp': 28,   // неподвижная опора ветряка в исходной рамке
    'fan_blades.webp': 28,  // вращающиеся лопасти без обрезки при полном обороте
    'fan_hub.webp': 28,     // отдельная неподвижная ступица
  };
  const LS_KEY = 'picnicPlacementV10';       // ключ не меняем: сейв владельца переживает версии
  const HISTORY_LIMIT = 80;

  // Метку сборки подставляет serve.py в app.html (?v=__BUILD__) и кладёт в window.__BUILD__:
  // она меняется при любой правке любого файла, поэтому спрайты не залипают в кэше и
  // переименовывать их больше не нужно. ASSET_V остаётся для точечных пометок.
  const BUILD = (typeof window !== 'undefined' && window.__BUILD__) || ASSET_VERSION;
  const assetUrl = src => 'assets/' + src + '?v=' + (ASSET_V[src] && !window.__BUILD__ ? ASSET_V[src] : BUILD);
  // Метка в шапке показывает ту сборку, которую реально открыл человек.
  (function paintBuild() {
    const label = 'сборка ' + BUILD;
    const stamp = document.getElementById('buildStamp');
    if (stamp) stamp.textContent = label;
    const badge = document.getElementById('buildBadge');
    if (badge) badge.textContent = label;
  })();

  // Следим за сборкой: как только на сервере появился новый хеш (я поправил файлы),
  // метка сама превращается в кнопку «⟳ обновить». Иначе легко просидеть в старой
  // странице и не понимать, почему правки не видны.
  (function watchBuild() {
    const badge = document.getElementById('buildBadge');
    if (!badge || !window.__BUILD__) return;
    let pending = false;
    const check = async () => {
      try {
        const res = await fetch('api/build', { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        if (data && data.stamp && data.stamp !== BUILD && !pending) {
          pending = true;
          badge.textContent = '⟳ есть обновление — обновить';
          badge.classList.add('stale');
          badge.style.pointerEvents = 'auto';
          badge.style.cursor = 'pointer';
          badge.addEventListener('click', () => location.reload());
          toast('Правки на сервере новее этой страницы: нажми «⟳ есть обновление» в углу.', true);
        }
      } catch (e) { /* сервер без /api/build — молчим */ }
    };
    setInterval(check, 15000);
    setTimeout(check, 4000);
  })();

  const $ = id => document.getElementById(id);
  const stageWrap = $('stageWrap'), scaler = $('scaler'), world = $('world'), itemsBox = $('items');

  const state = { items: [], selectedId: null, scale: 1 };
  const byId = id => state.items.find(i => i.id === id);
  const childrenOf = pid => state.items.filter(i => i.bind === pid);

  /* ---------- картинки: одна загрузка на файл, ошибки не глотаем ---------- */
  const images = new Map();
  const aspects = {};
  const failed = [];

  function ensureImage(src) {
    if (!src) return null;
    let rec = images.get(src);
    if (rec) return rec;
    const im = new Image();
    im.decoding = 'async';
    im.alt = '';
    const ready = new Promise((resolve, reject) => {
      im.onload = () => {
        if (im.naturalWidth) aspects[src] = im.naturalHeight / im.naturalWidth;
        resolve(im);
      };
      im.onerror = () => reject(new Error(src));
    });
    im.src = assetUrl(src);
    rec = { im, ready };
    images.set(src, rec);
    return rec;
  }

  const aspectOf = src => aspects[src] || 1;
  const rectOf = it => {
    const h = it.w * aspectOf(it.src) * (it.sy || 1);
    return { x: it.x, y: it.y, w: it.w, h };
  };

  async function preload(sources, onProgress) {
    const list = [...new Set(sources.filter(Boolean))];
    let done = 0;
    await Promise.all(list.map(src => ensureImage(src).ready
      .catch(() => { if (!failed.includes(src)) failed.push(src); })
      .then(() => { done += 1; if (onProgress) onProgress(done, list.length, src); })));
    return failed;
  }

  /* ---------- история действий (отмена/повтор) ---------- */
  const past = [], future = [];
  const snapshot = () => JSON.stringify(state.items);

  function pushHistory() {
    edited = true;
    const snap = snapshot();
    if (past.length && past[past.length - 1] === snap) return;
    past.push(snap);
    if (past.length > HISTORY_LIMIT) past.shift();
    future.length = 0;
    syncUndo();
  }

  function applySnapshot(snap) {
    state.items = JSON.parse(snap);
    if (!byId(state.selectedId)) state.selectedId = null;
    state.items.forEach(it => ensureImage(it.src));
    render();
  }

  function undo() {
    if (!past.length) return;
    future.push(snapshot());
    applySnapshot(past.pop());
    syncUndo();
  }

  function redo() {
    if (!future.length) return;
    past.push(snapshot());
    applySnapshot(future.pop());
    syncUndo();
  }

  function syncUndo() {
    const u = $('btnUndo'), r = $('btnRedo');
    if (u) u.disabled = !past.length;
    if (r) r.disabled = !future.length;
  }

  /* ---------- вид: вписать в окно, зум и панорама картинки ---------- */
  const MIN_ZOOM = 1, MAX_ZOOM = 6, ZOOM_STEP = 1.3;
  const view = { base: 0.5, zoom: 1, panX: 0, panY: 0 };

  const viewport = () => ({ w: scaler.clientWidth, h: scaler.clientHeight });

  // Панораму не пускаем дальше краёв картинки: при зуме 100 % её нет совсем.
  function clampPan() {
    const { w, h } = viewport();
    const s = view.base * view.zoom;
    const maxX = Math.max(0, (WORLD_W * s - w) / 2);
    const maxY = Math.max(0, (WORLD_H * s - h) / 2);
    view.panX = Math.min(maxX, Math.max(-maxX, view.panX));
    view.panY = Math.min(maxY, Math.max(-maxY, view.panY));
  }

  function applyView() {
    const { w, h } = viewport();
    clampPan();
    const s = view.base * view.zoom;
    const x = (w - WORLD_W * s) / 2 + view.panX;
    const y = (h - WORLD_H * s) / 2 + view.panY;
    world.style.transform = `translate(${x}px, ${y}px) scale(${s})`;
    state.scale = s;                       // им пользуется перетаскивание предметов
    const label = $('zoomLabel');
    if (label) label.textContent = Math.round(view.zoom * 100) + '%';
  }

  // Показать предмет крупно: зум к нему и центрирование в кадре.
  // Нужно, чтобы разглядывать анимацию (капли, рябь, мерцание рун) без ловли колесом.
  function focusOn(id, zoom = 3) {
    const it = byId(id);
    if (!it) return;
    const r = rectOf(it);
    const cxw = it.x + r.w / 2, cyw = it.y + r.h / 2;
    const { w, h } = viewport();
    // Предмет у края сцены не встанет в центр при малом зуме: панораму не пускаем
    // за края картинки. Поднимаем зум ровно настолько, насколько нужно.
    const needX = w / Math.max(1e-6, WORLD_W - 2 * Math.abs(WORLD_W / 2 - cxw));
    const needY = h / Math.max(1e-6, WORLD_H - 2 * Math.abs(WORLD_H / 2 - cyw));
    const need = Math.max(needX, needY) / view.base;
    view.zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.max(zoom, Math.ceil(need * 100) / 100)));
    const s = view.base * view.zoom;
    view.panX = w / 2 - cxw * s - (w - WORLD_W * s) / 2;
    view.panY = h / 2 - cyw * s - (h - WORLD_H * s) / 2;
    applyView();
  }

  function fit() {
    const { w, h } = viewport();
    view.base = Math.max(0.05, Math.min(w / WORLD_W, h / WORLD_H));
    applyView();
  }

  // Зум к точке: точка мира под якорем остаётся на месте (курсор, центр, середина щипка).
  function setZoom(next, anchorX, anchorY) {
    const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next));
    const { w, h } = viewport();
    const s1 = view.base * view.zoom;
    const x1 = (w - WORLD_W * s1) / 2 + view.panX;
    const y1 = (h - WORLD_H * s1) / 2 + view.panY;
    const ax = typeof anchorX === 'number' ? anchorX : w / 2;
    const ay = typeof anchorY === 'number' ? anchorY : h / 2;
    const u = (ax - x1) / s1;
    const v = (ay - y1) / s1;
    view.zoom = zoom;
    const s2 = view.base * zoom;
    view.panX = ax - u * s2 - (w - WORLD_W * s2) / 2;
    view.panY = ay - v * s2 - (h - WORLD_H * s2) / 2;
    applyView();
  }

  const zoomBy = (factor, anchorX, anchorY) => setZoom(view.zoom * factor, anchorX, anchorY);

  function resetView() {
    view.zoom = 1;
    view.panX = 0;
    view.panY = 0;
    fit();
  }

  addEventListener('resize', () => fit());

  /* ---------- привязка к мангалу ---------- */
  function snapshotKids(parent) {
    const r = rectOf(parent);
    return {
      kids: childrenOf(parent.id).map(k => ({
        id: k.id,
        relX: (k.x - r.x) / r.w,
        relY: (k.y - r.y) / r.h,
        relW: k.w / r.w,
      })),
    };
  }

  function applyKids(snap, parent) {
    const nr = rectOf(parent);
    snap.kids.forEach(k => {
      const child = byId(k.id);
      if (!child) return;
      child.x = nr.x + k.relX * nr.w;
      child.y = nr.y + k.relY * nr.h;
      child.w = Math.max(5, k.relW * nr.w);
    });
  }

  function withKids(parent, mutate) {
    const snap = childrenOf(parent.id).length ? snapshotKids(parent) : null;
    mutate();
    if (snap) applyKids(snap, parent);
    render();
  }

  /* ---------- анимация рукомойника (washbasin_anim.css) ---------- */
  // Правило владельца: капли, рябь и руны — отдельным слоем поверх статичного спрайта,
  // сам спрайт не перекраиваем. Слой живёт внутри рамки предмета, поэтому едет и
  // масштабируется вместе с ним.
  const ANIM_KEY = 'picnicAnimOn';
  const ANIM_SRC = 'washbasin.webp';
  let animOn = (() => {
    try { return localStorage.getItem(ANIM_KEY) !== '0'; } catch (e) { return true; }
  })();

  function buildWashbasinLayer() {
    const layer = document.createElement('div');
    layer.className = 'wa-layer';
    layer.style.setProperty('--wa-sprite', `url("${assetUrl(ANIM_SRC)}")`);
    // задержки разнесены, чтобы капли и круги не били в такт
    layer.innerHTML = [
      '<div class="wa-thread"></div>',
      '<div class="wa-drop" style="--wa-delay:0s"></div>',
      '<div class="wa-drop" style="--wa-delay:1.1s"></div>',
      '<div class="wa-ripple" style="--wa-delay:.15s"></div>',
      '<div class="wa-ripple" style="--wa-delay:1.05s"></div>',
      '<div class="wa-ripple" style="--wa-delay:1.95s"></div>',
      '<div class="wa-shimmer"></div>',
      '<div class="wa-runes"></div>',
    ].join('');
    return layer;
  }

  /* ---------- анимация мангала (mangal_anim.css) ---------- */
  // Огонь, угли, искры и дым — тоже отдельным слоем поверх спрайта stand.webp.
  // Позиции считаются в процентах от рамки спрайта, поэтому слой едет вместе с предметом.
  function buildMangalLayer() {
    const layer = document.createElement('div');
    layer.className = 'wa-layer mg-layer';
    const parts = ['<span class="mg-halo"></span>', '<span class="mg-bed"></span>'];
    // угли: 12 точек по полосе 12–88% ширины, 56–66% высоты, ритм у каждой свой
    for (let i = 0; i < 12; i++) {
      const x = 12 + (i * 76) / 11 + (i % 3) * 1.2;
      const y = 56 + (i % 4) * 3.1;
      parts.push(`<span class="mg-ember" style="--x:${x.toFixed(1)}%;--y:${y.toFixed(1)}%;` +
                 `--dl:${(i * 0.37).toFixed(2)}s;--du:${(2.4 + (i % 5) * 0.42).toFixed(2)}s"></span>`);
    }
    // пламя: четыре языка со сдвигом по фазе
    [46.5, 50, 53.5, 57].forEach((x, i) => {
      parts.push(`<span class="mg-flame" style="--x:${x}%;--dl:${(i * 0.23).toFixed(2)}s;` +
                 `--du:${(1.15 + i * 0.19).toFixed(2)}s;--hh:${26 + (i % 2) * 7}%"></span>`);
    });
    // искры: 10 штук, разлетаются в разные стороны
    for (let i = 0; i < 10; i++) {
      const x = 18 + (i * 64) / 9;
      const dx = (i % 2 ? -1 : 1) * (6 + (i % 4) * 5);
      parts.push(`<span class="mg-spark" style="--x:${x.toFixed(1)}%;--dx:${dx}px;` +
                 `--dl:${(i * 0.53).toFixed(2)}s;--du:${(2.6 + (i % 3) * 0.9).toFixed(2)}s"></span>`);
    }
    layer.innerHTML = parts.join('');
    return layer;
  }

  /* ---------- анимация дымника (hood_anim.css) ---------- */
  // Задание владельца: «немного дыма из верхней трубы и блики и жар небольшой».
  // Труба у спрайта сверху (устье 43–58% ширины на 4–8% высоты), поэтому дым уходит
  // выше рамки спрайта — слой с классом hd-layer не обрезается.
  function buildHoodLayer() {
    const layer = document.createElement('div');
    layer.className = 'wa-layer hd-layer';
    layer.innerHTML = [
      // пять струек дыма из трубы, разнесённых по фазе — вместе дают сплошной столбик
      '<span class="hd-smoke" style="--x:48%;--dx:-14px;--dl:0s;--du:6.6s"></span>',
      '<span class="hd-smoke" style="--x:50%;--dx:2px;--dl:1.3s;--du:7.2s"></span>',
      '<span class="hd-smoke" style="--x:52%;--dx:12px;--dl:2.6s;--du:6.9s"></span>',
      '<span class="hd-smoke" style="--x:49%;--dx:-6px;--dl:3.9s;--du:7.6s"></span>',
      '<span class="hd-smoke" style="--x:51%;--dx:8px;--dl:5.2s;--du:6.3s"></span>',
      // жар снизу и два блика на куполе
      '<span class="hd-heat"></span>',
      '<span class="hd-gleam" style="--x:33%;--y:38%;--sw:30%;--sh:17%;--dx:10px;--du:8.6s;--dl:.4s"></span>',
      '<span class="hd-gleam" style="--x:63%;--y:56%;--sw:24%;--sh:13%;--dx:-12px;--du:9.4s;--dl:3.1s"></span>',
      // редкий блик на кромке трубы
      '<span class="hd-spark"></span>',
    ].join('');
    return layer;
  }

  /* ---------- огненный мох: тлеющие искры (moss_anim.css) ---------- */
  // Выбор владельца (2026-12-27): «Тлеющие искры» — мох для розжига тлеет, а не горит:
  // четыре искры редко вспыхивают на поверхности купола, всплывают вверх и гаснут
  // (циклы 12–16 с, видима первая часть цикла), плюс слабое свечение подложки.
  // Точки рождения — по замеренному профилю купола спрайта moss (700×366):
  // пик в середине, к краям поверхность спускается.
  function buildMossLayer() {
    const layer = document.createElement('div');
    layer.className = 'wa-layer ms-layer';
    layer.innerHTML = [
      '<span class="ms-glow"></span>',
      '<span class="ms-spark" style="--x:27%;--y0:20%;--y1:-28%;--dx:-3px;--dl:0s;--du:13.5s"></span>',
      '<span class="ms-spark" style="--x:38%;--y0:13%;--y1:-35%;--dx:2px;--dl:3.8s;--du:16s"></span>',
      '<span class="ms-spark" style="--x:52%;--y0:6%;--y1:-42%;--dx:4px;--dl:7.5s;--du:12s"></span>',
      '<span class="ms-spark" style="--x:66%;--y0:18%;--y1:-30%;--dx:-2px;--dl:10.2s;--du:15s"></span>',
    ].join('');
    return layer;
  }

  /* ---------- свет от мангала на тенте (canopy_light.css) ---------- */
  // Задание владельца: «тент — свет и тени от мангала». Форма тента не двигается:
  // тёплый отсвет справа-снизу (мангал стоит справа от тента), быстрое мерцание у угла,
  // медленно ползущие тени по левой части полотна и тёплая кромка снизу.
  function buildCanopyLightLayer() {
    const layer = document.createElement('div');
    layer.className = 'wa-layer';
    // спрайт как маска: иначе свет ложится и на фон вокруг тента
    layer.style.setProperty('--wa-sprite', `url("${assetUrl('canopy.webp')}")`);
    layer.innerHTML = [
      '<span class="cn-fire"></span>',
      '<span class="cn-flicker"></span>',
      '<span class="cn-shade" style="--x:30%;--y:18%;--rw:11%;--rh:5%;--du:15s;--dl:0s"></span>',
      '<span class="cn-shade" style="--x:52%;--y:22%;--rw:8%;--rh:4%;--du:19s;--dl:4.5s"></span>',
      '<span class="cn-rim"></span>',
    ].join('');
    return layer;
  }

  /* ---------- свет и тени на гамаке (hammock_light.css) ---------- */
  // Форма спрайта не движется: только свет и мягкие тени на ткани.
  // Маска повторяет сам спрайт, поэтому слой следует за flip и sy вместе с картинкой.
  function buildHammockLightLayer() {
    const layer = document.createElement('div');
    layer.className = 'wa-layer hm-layer';
    layer.style.setProperty('--wa-sprite', `url("${assetUrl('hammock_poles.webp')}")`);
    layer.innerHTML = [
      '<span class="hm-light"></span>',
      '<span class="hm-shade" style="--x:30%;--y:57%;--rx:22%;--ry:11%;--du:8.6s;--dl:0s"></span>',
      '<span class="hm-shade" style="--x:66%;--y:61%;--rx:18%;--ry:9%;--du:10.4s;--dl:3.2s"></span>',
      '<span class="hm-rim"></span>',
    ].join('');
    return layer;
  }

  /* ---------- ветряк: неподвижная стойка, ступица и отдельные лопасти ---------- */
  // Черновик geometry: исходная рамка 476×926 сохранена, центр черновика — (200,350).
  // fan_blades.webp и fan_hub.webp — один padded-кадр 1200×1200 с центром (600,600).
  // Ступица живёт в той же наклонённой плоскости, но не получает animation rotateZ.
  const FAN_FRAME = Object.freeze({
    width: 476, height: 926, hubX: 200, hubY: 350,
    stageSize: 680, perspective: 1800,
  });

  function buildFanLayer() {
    const layer = document.createElement('div');
    layer.className = 'wa-layer fan-layer';
    layer.style.setProperty('--wa-sprite', `url("${assetUrl('fan_blades.webp')}")`);
    const stage = document.createElement('div');
    stage.className = 'fan-stage';
    const tilt = document.createElement('div');
    tilt.className = 'fan-tilt';
    const rotor = document.createElement('img');
    rotor.className = 'fan-rotor';
    rotor.src = assetUrl('fan_blades.webp');
    rotor.alt = '';
    rotor.draggable = false;
    rotor.decoding = 'async';
    rotor.setAttribute('aria-hidden', 'true');
    const hub = document.createElement('img');
    hub.className = 'fan-hub';
    hub.src = assetUrl('fan_hub.webp');
    hub.alt = '';
    hub.draggable = false;
    hub.decoding = 'async';
    hub.setAttribute('aria-hidden', 'true');
    tilt.append(rotor, hub);
    stage.appendChild(tilt);
    layer.appendChild(stage);
    // Загружаем производные слои вместе с основным спрайтом; иначе при первом
    // включении анимации может промелькнуть исходная картинка.
    ensureImage('fan_tower.webp');
    ensureImage('fan_blades.webp');
    ensureImage('fan_hub.webp');
    return layer;
  }

  function paintFanMetrics(it) {
    const rec = els.get(it.id);
    const stage = rec && rec.wrap.querySelector('.fan-stage');
    if (!stage) return;
    // Стage квадратный в координатах исходного кадра. При resize он масштабируется
    // вместе с предметом, поэтому перспектива не остаётся фиксированной 1800px.
    const scale = it.w / FAN_FRAME.width;
    const size = FAN_FRAME.stageSize * scale;
    stage.style.left = `${FAN_FRAME.hubX * scale - size / 2}px`;
    stage.style.top = `${FAN_FRAME.hubY * scale - size / 2}px`;
    stage.style.width = `${size}px`;
    stage.style.height = `${size}px`;
    stage.parentElement.style.setProperty('--fan-perspective', `${FAN_FRAME.perspective * scale}px`);
  }

  /* ---------- солнце: свечение диска и качание на цепях ---------- */
  // Качание живёт на отдельной обёртке .sun-motion, поэтому inline transform
  // картинки scaleX(flip) scaleY(sy) не перезаписывается анимацией.
  function buildSunLayer() {
    const layer = document.createElement('div');
    layer.className = 'wa-layer sun-layer';
    layer.style.setProperty('--wa-sprite', `url("${assetUrl('sun.webp')}")`);
    layer.innerHTML = '<span class="sun-halo"></span><span class="sun-glow"></span>';
    return layer;
  }

  /* ---------- остальные предметы сцены (items_anim.css) ----------
     Решения владельца (2026-12-27, опрос по каждому предмету): каждый предмет —
     своим приёмом, форма везде неподвижна. Координаты — % от рамки спрайта,
     точки пара/свечений замерены по альфе спрайтов. */
  function itLayer(parts) {
    const layer = document.createElement('div');
    layer.className = 'wa-layer it-layer';
    layer.innerHTML = parts.join('');
    return layer;
  }
  const itSpan = (cls, style) => `<span class="${cls}"${style ? ` style="${style}"` : ''}></span>`;

  // Чайник: пар из носика двумя струйками (носик — правый выступ спрайта, ~87–92% ширины сверху)
  function buildKettleLayer() {
    /* Носик — слева на спрайте (кончик ~3%/47%): пар рождается у его среза
       и уходит вверх; слой едет и зеркалится вместе с картинкой. Размеры
       намеренно крупные: на масштабе всей сцены чайник ~30px, и струя
       обязана читаться сразу и без зума (требование владельца 2026-12-27). */
    return itLayer([
      itSpan('it-steam', '--x:7%;--y0:28%;--dx:-10px;--dl:0s;--du:5.2s;--rise:56%;--sw:56%;--sh:36%'),
      itSpan('it-steam', '--x:10%;--y0:31%;--dx:9px;--dl:1.8s;--du:5.9s;--rise:62%;--sw:48%;--sh:32%'),
      itSpan('it-steam', '--x:5%;--y0:33%;--dx:-3px;--dl:3.4s;--du:6.5s;--rise:50%;--sw:42%;--sh:30%'),
    ]);
  }
  // Ледяной ящик: редкий холодный пар над крышкой + морозный блик по металлу
  function buildIceboxLayer() {
    /* Морозное сияние: весь ящик медленно дышит ледяным светом по маске
       спрайта. Пар сверху, ползущие пятна и искры по светлой крышке
       владелец отклонил (2026-12-27). */
    const layer = itLayer([
      itSpan('it-frost', '--du:3.6s'),
    ]);
    layer.style.setProperty('--wa-sprite', `url("${assetUrl('icebox.webp')}")`);
    return layer;
  }
  // Ведро угля: угли в ведре тлеют — красное дыхание кучи у верхнего обода, без искр
  function buildBucketLayer() {
    /* Тлеющие угли по маске спрайта: жар — только по самой куче и кромке
       обода, эллипсы выровнены по бортикам ведра, за край не вылезает
       (первая версия овалами поверх была признана дешёвкой, 2026-12-27). */
    const layer = itLayer([
      itSpan('it-ember', '--it-rgb:255, 110, 30;--ex:50%;--ey:38%;--ew:88%;--eh:34%;--du:4.7s;--dl:0s'),
      itSpan('it-ember', '--it-rgb:255, 190, 80;--ex:43%;--ey:34%;--ew:46%;--eh:22%;--du:3.1s;--dl:1.3s'),
    ]);
    layer.style.setProperty('--wa-sprite', `url("${assetUrl('bucket.webp')}")`);
    return layer;
  }
  // Мехи: без движения — только проблеск на металле и слабый отсвет (лежат неподвижно)
  function buildBellowsLayer() {
    /* Мехи лежат неподвижно: одна бегущая световая полоса-отблеск проходит
       по корпусу от кончика носика к ручкам и гаснет (2026-12-27). */
    const layer = itLayer([
      itSpan('it-sweep', '--du:6s'),
    ]);
    layer.style.setProperty('--wa-sprite', `url("${assetUrl('bellows.webp')}")`);
    return layer;
  }
  // Решётка: прутья мерцают от жара в такте мангала (2,35 с)
  function buildGrateLayer() {
    /* Жар под прутьями: тёплое мерцание по маске решётки в такте мангала
       (2,35 с) + горячее ядро в центре чуть быстрее (решение владельца). */
    const layer = itLayer([
      itSpan('it-ember', '--it-rgb:255, 120, 40;--ex:50%;--ey:55%;--ew:85%;--eh:70%;--du:2.35s;--dl:0s'),
      itSpan('it-ember', '--it-rgb:255, 175, 75;--ex:50%;--ey:50%;--ew:50%;--eh:45%;--du:1.9s;--dl:.7s'),
    ]);
    layer.style.setProperty('--wa-sprite', `url("${assetUrl('grate.webp')}")`);
    return layer;
  }
  // Шампуры: пар от мяса тремя струйками + редкие взблески на металле прутьев
  function buildSkewersLayer() {
    /* Белый мерцающий ореол по всему силуэту объекта (заказ владельца
       2026-12-27): копия спрайта с drop-shadow, мигает непрозрачностью. */
    const layer = itLayer([
      itSpan('it-halo', '--du:5.5s'),
    ]);
    layer.style.setProperty('--wa-sprite', `url("${assetUrl('skewers.webp')}")`);
    return layer;
  }
  // Поленница: тёплые блики в случайном порядке по брёвнам (ритмы разнесены нерегулярно)
  function buildPileLayer() {
    /* Тёплые блики на спилах брёвен вразнобой: каждый спил по маске
       спрайта мягко вспыхивает и гаснет в своём ритме (решение владельца:
       порядок случайный, к мху не привязано). */
    const layer = itLayer([
      itSpan('it-ember', '--it-rgb:255, 180, 90;--ex:13%;--ey:44%;--ew:20%;--eh:30%;--it-ember-k:.45;--du:4.2s;--dl:.3s'),
      itSpan('it-ember', '--it-rgb:255, 170, 80;--ex:30%;--ey:44%;--ew:20%;--eh:30%;--it-ember-k:.45;--du:5.5s;--dl:1.8s'),
      itSpan('it-ember', '--it-rgb:255, 185, 95;--ex:41%;--ey:58%;--ew:21%;--eh:31%;--it-ember-k:.45;--du:6.8s;--dl:3.4s'),
      itSpan('it-ember', '--it-rgb:255, 170, 80;--ex:52%;--ey:72%;--ew:20%;--eh:30%;--it-ember-k:.45;--du:7.5s;--dl:.9s'),
      itSpan('it-ember', '--it-rgb:255, 180, 90;--ex:37%;--ey:82%;--ew:21%;--eh:30%;--it-ember-k:.45;--du:5s;--dl:2.6s'),
    ]);
    layer.style.setProperty('--wa-sprite', `url("${assetUrl('pile.webp')}")`);
    return layer;
  }
  // Стол: слабый тёплый свет по столешнице в такте мангала
  function buildTableLayer() {
    /* Свет огня по столешнице в такте мангала: тёплый пульс по маске
       спрайта на всю поверхность спила, кольца фактуры сквозь него. */
    const layer = itLayer([
      itSpan('it-ember', '--it-rgb:255, 165, 75;--it-ember-k:.65;--ex:50%;--ey:22%;--ew:78%;--eh:36%;--du:2.35s;--dl:0s'),
    ]);
    layer.style.setProperty('--wa-sprite', `url("${assetUrl('table.webp')}")`);
    return layer;
  }
  // Стулья: медленная волна света по спинкам (маска — сам спрайт chair.webp, общий для обоих)
  function buildChairWaveLayer() {
    const layer = itLayer([itSpan('it-wave', '--du:11s')]);
    layer.style.setProperty('--wa-sprite', `url("${assetUrl('chair.webp')}")`);
    return layer;
  }
  // Банка корнишонов: ползущий блик по стеклу + редкие вспышки
  function buildJarLayer() {
    const layer = itLayer([
      itSpan('it-ember', '--it-rgb:120, 220, 90;--it-ember-k:.5;--ex:50%;--ey:45%;--ew:100%;--eh:100%;--du:5.5s'),
      itSpan('it-flash', '--x:22%;--y:6%;--sw:8%;--sh:5%;--dl:0s;--du:3.6s'),
      itSpan('it-flash', '--x:74%;--y:7%;--sw:8%;--sh:5%;--dl:1.1s;--du:4.4s'),
      itSpan('it-flash', '--x:30%;--y:20%;--sw:7%;--sh:4.5%;--dl:2s;--du:3.2s'),
      itSpan('it-flash', '--x:16%;--y:48%;--sw:7%;--sh:4.5%;--dl:.6s;--du:5s'),
      itSpan('it-flash', '--x:52%;--y:38%;--sw:8%;--sh:5%;--dl:1.7s;--du:4s'),
      itSpan('it-flash', '--x:80%;--y:55%;--sw:7%;--sh:4.5%;--dl:2.6s;--du:4.8s'),
      itSpan('it-flash', '--x:45%;--y:78%;--sw:8%;--sh:5%;--dl:.3s;--du:5.4s'),
    ]);
    layer.style.setProperty('--wa-sprite', `url("${assetUrl('jar.webp')}")`);
    return layer;
  }
  // Кувшин кваса: ползущий блик + редкие вспышки
  function buildJugLayer() {
    const layer = itLayer([
      itSpan('it-ember', '--it-rgb:255, 200, 60;--it-ember-k:.5;--ex:50%;--ey:45%;--ew:100%;--eh:100%;--du:6.5s;--dl:1s'),
      itSpan('it-flash', '--x:48%;--y:4%;--sw:8%;--sh:4%;--dl:0s;--du:4s'),
      itSpan('it-flash', '--x:30%;--y:11%;--sw:7%;--sh:3.5%;--dl:1.3s;--du:3.4s'),
      itSpan('it-flash', '--x:42%;--y:22%;--sw:7%;--sh:3.5%;--dl:2.1s;--du:4.6s'),
      itSpan('it-flash', '--x:18%;--y:55%;--sw:8%;--sh:4%;--dl:.7s;--du:5.2s'),
      itSpan('it-flash', '--x:45%;--y:68%;--sw:8%;--sh:4%;--dl:1.8s;--du:3.8s'),
      itSpan('it-flash', '--x:78%;--y:30%;--sw:7%;--sh:3.5%;--dl:2.8s;--du:5s'),
      itSpan('it-flash', '--x:65%;--y:85%;--sw:8%;--sh:4%;--dl:.4s;--du:5.6s'),
    ]);
    layer.style.setProperty('--wa-sprite', `url("${assetUrl('jug.webp')}")`);
    return layer;
  }
  // Бидон: блики ползут по металлу корпуса
  function buildBidonLayer() {
    const layer = itLayer([
      itSpan('it-sweep', '--swp-ang:90deg;--swp-from:112%;--swp-to:-12%;--du:6s'),
    ]);
    layer.style.setProperty('--wa-sprite', `url("${assetUrl('bidon.webp')}")`);
    return layer;
  }
  // Ящик для снеди: отблески в нескольких местах — три пятна света в разных точках
  function buildCrateLayer() {
    /* Тёплый свет по снеди (хлеб, яблоки, колбаса) в такте мангала +
       искорки блеска по металлу ящика — всё по маске спрайта. */
    const layer = itLayer([
      itSpan('it-ember', '--it-rgb:255, 170, 80;--it-ember-k:.5;--ex:35%;--ey:22%;--ew:30%;--eh:20%;--du:2.35s'),
      itSpan('it-ember', '--it-rgb:255, 170, 80;--it-ember-k:.5;--ex:52%;--ey:31%;--ew:22%;--eh:16%;--du:2.35s;--dl:.12s'),
      itSpan('it-ember', '--it-rgb:255, 170, 80;--it-ember-k:.45;--ex:64%;--ey:15%;--ew:15%;--eh:20%;--du:2.35s;--dl:.24s'),
      itSpan('it-flash', '--x:8%;--y:42%;--sw:7%;--sh:6%;--dl:0s;--du:4.6s'),
      itSpan('it-flash', '--x:29%;--y:50%;--sw:7%;--sh:6%;--dl:1.4s;--du:5.4s'),
      itSpan('it-flash', '--x:30%;--y:68%;--sw:8%;--sh:6%;--dl:2.3s;--du:4s'),
      itSpan('it-flash', '--x:12%;--y:88%;--sw:7%;--sh:6%;--dl:.7s;--du:5s'),
      itSpan('it-flash', '--x:52%;--y:90%;--sw:7%;--sh:6%;--dl:3s;--du:6s'),
      itSpan('it-flash', '--x:82%;--y:32%;--sw:7%;--sh:6%;--dl:1.9s;--du:4.4s'),
    ]);
    layer.style.setProperty('--wa-sprite', `url("${assetUrl('crate.webp')}")`);
    return layer;
  }
  // Камни-валуны: слабый тёплый отсвет от мангала в такте огня
  function buildStonesLayer() {
    const layer = itLayer([
      itSpan('it-ember', '--it-rgb:255, 155, 75;--it-ember-k:.5;--ex:50%;--ey:42%;--ew:88%;--eh:72%;--du:4.8s'),
    ]);
    layer.style.setProperty('--wa-sprite', `url("${assetUrl('stones.webp')}")`);
    return layer;
  }

  // какой спрайт какую анимацию получает; слой пересобирается только при смене спрайта
  const ANIM_LAYERS = {
    [ANIM_SRC]: buildWashbasinLayer,
    'stand.webp': buildMangalLayer,
    'smoke.webp': buildHoodLayer,
    'moss.webp': buildMossLayer,
    'kettle.webp': buildKettleLayer,
    'icebox.webp': buildIceboxLayer,
    'bucket.webp': buildBucketLayer,
    'bellows.webp': buildBellowsLayer,
    'grate.webp': buildGrateLayer,
    'skewers.webp': buildSkewersLayer,
    'pile.webp': buildPileLayer,
    'table.webp': buildTableLayer,
    'chair.webp': buildChairWaveLayer,
    'jar.webp': buildJarLayer,
    'jug.webp': buildJugLayer,
    'bidon.webp': buildBidonLayer,
    'crate.webp': buildCrateLayer,
    'stones.webp': buildStonesLayer,
    'canopy.webp': buildCanopyLightLayer,
    'hammock_poles.webp': buildHammockLightLayer,
    'fan.webp': buildFanLayer,
    'sun.webp': buildSunLayer,
  };

  function syncAnim(it, rec) {
    const build = ANIM_LAYERS[it.src];
    const want = animOn && !!build;
    // При выключенной анимации вентилятор снова показывает исходный спрайт целиком.
    const baseSrc = want && it.src === 'fan.webp' ? 'fan_tower.webp' : it.src;
    const src = assetUrl(baseSrc);
    if (rec.img.getAttribute('src') !== src) rec.img.src = src;

    const motion = rec.motion && it.src === 'sun.webp' ? rec.motion : null;
    if (rec.motion) rec.motion.classList.toggle('sun-animated', !!motion && want);
    const parent = motion || rec.wrap;
    let have = rec.wrap.querySelector('.wa-layer');
    if (want && have && have.dataset.for !== it.src) { have.remove(); have = null; }
    if (want && !have) {
      const layer = build();
      layer.dataset.for = it.src;
      parent.appendChild(layer);
    } else if (!want && have) have.remove();
    // Картинка живёт со своим transform (flip и sy), а рамка предмета — без него.
    // Слой обязан повторять трансформацию, иначе маска-спрайт и координаты света съезжают.
    const layer = want ? rec.wrap.querySelector('.wa-layer') : null;
    if (layer) {
      layer.style.transformOrigin = 'bottom center';
      layer.style.transform = rec.img.style.transform;
      paintFanMetrics(it);
    }
  }

  function syncAnimPause() {
    const paused = document.visibilityState === 'hidden';
    document.querySelectorAll('.wa-layer, .sun-motion').forEach(el => el.classList.toggle('wa-paused', paused));
  }

  /* ---------- отрисовка сцены (DOM переиспользуем) ---------- */
  const els = new Map();

  function elementFor(it) {
    let rec = els.get(it.id);
    if (rec) return rec;
    const wrap = document.createElement('div');
    wrap.className = 'item';
    wrap.dataset.id = it.id;
    const img = document.createElement('img');
    img.draggable = false;
    img.decoding = 'async';
    let motion = null;
    if (it.src === 'sun.webp') {
      // Отдельный родитель для лёгкого качания: сам <img> продолжает получать
      // только scaleX/scaleY из расстановки, без конфликта с CSS-animations.
      motion = document.createElement('div');
      motion.className = 'sun-motion';
      motion.appendChild(img);
      wrap.appendChild(motion);
    } else {
      wrap.appendChild(img);
    }
    const handle = document.createElement('div');
    handle.className = 'handle';
    handle.dataset.id = it.id;
    handle.title = 'Тяни для размера';
    wrap.appendChild(handle);
    rec = { wrap, img, handle, motion };
    els.set(it.id, rec);
    return rec;
  }

  function paintItem(it) {
    const rec = els.get(it.id);
    if (!rec) return;
    rec.wrap.style.left = it.x + 'px';
    rec.wrap.style.top = it.y + 'px';
    rec.wrap.style.width = it.w + 'px';
    paintFanMetrics(it);
  }

  function render() {
    const seen = new Set();
    state.items.forEach((it, index) => {
      seen.add(it.id);
      const rec = elementFor(it);
      // Адрес базового спрайта устанавливает syncAnim: для вентилятора при
      // включённых анимациях это fan_tower.webp, иначе исходный it.src.
      rec.img.alt = it.label;
      rec.img.style.transformOrigin = 'bottom center';
      rec.img.style.transform = `scaleX(${it.flip ? -1 : 1}) scaleY(${it.sy || 1})`;
      rec.wrap.style.left = it.x + 'px';
      rec.wrap.style.top = it.y + 'px';
      rec.wrap.style.width = it.w + 'px';
      rec.wrap.style.zIndex = String(index + 1);
      rec.wrap.classList.toggle('selected', it.id === state.selectedId);
      rec.wrap.classList.toggle('hidden-item', !!it.hidden);
      rec.wrap.hidden = !!it.hidden;
      syncAnim(it, rec);
      itemsBox.appendChild(rec.wrap);  // порядок в DOM = порядок наложения
      ensureImage(it.src);
    });
    for (const [id, rec] of els) {
      if (seen.has(id)) continue;
      rec.wrap.remove();
      els.delete(id);
    }
    renderList();
    syncPanel();
    scheduleSave();
  }

  function renderList() {
    const ol = $('list');
    ol.innerHTML = '';
    [...state.items].reverse().forEach(it => {
      const li = document.createElement('li');
      if (it.id === state.selectedId) li.className = 'sel';
      if (it.hidden) li.classList.add('hidden');
      const nm = document.createElement('span');
      nm.className = 'nm';
      nm.textContent = it.label;
      const up = document.createElement('button');
      up.type = 'button';
      up.textContent = '▲';
      up.title = 'Слой выше';
      up.onclick = e => { e.stopPropagation(); moveLayer(it.id, 1); };
      const dn = document.createElement('button');
      dn.type = 'button';
      dn.textContent = '▼';
      dn.title = 'Слой ниже';
      dn.onclick = e => { e.stopPropagation(); moveLayer(it.id, -1); };
      const eye = document.createElement('button');
      eye.type = 'button';
      eye.textContent = it.hidden ? '—' : '👁';
      eye.title = 'Показать/спрятать';
      eye.onclick = e => {
        e.stopPropagation();
        pushHistory();
        it.hidden = !it.hidden;
        render();
      };
      li.dataset.id = it.id;
      li.title = 'Тяни строку, чтобы поменять слои';
      li.append(nm, up, dn, eye);
      li.onclick = () => {
        if (Date.now() - listDragTouchedAt < 300) return;   // это было перетаскивание, не выбор
        select(it.id);
      };
      ol.appendChild(li);
    });
  }

  function syncPanel() {
    const it = byId(state.selectedId);
    $('selName').textContent = it ? it.label : '— ничего не выбрано';
    $('inW').value = it ? it.w : 100;
    $('numW').value = it ? Math.round(it.w) : '';
    $('numX').value = it ? Math.round(it.x) : '';
    $('numY').value = it ? Math.round(it.y) : '';
    $('inSY').value = it ? Math.round((it.sy || 1) * 100) : 100;
    const note = $('bindNote');
    if (!note) return;
    if (!it) note.textContent = '';
    else if (it.bind) note.textContent = 'Привязан к мангалу: едет и растёт вместе с ним.';
    else if (childrenOf(it.id).length) {
      note.textContent = `Мангал держит: ${childrenOf(it.id).map(c => c.label).join(', ')} — едут за ним.`;
    } else note.textContent = '';
  }

  // Перетаскивание в списке: список показан сверху вниз (верхний слой первым),
  // state.items — снизу вверх, поэтому после перестановки разворачиваем.
  let listDrag = null;
  let listDragTouchedAt = 0;

  function listPointerDown(e) {
    const li = e.target.closest && e.target.closest('#list li');
    if (!li) return;
    if (e.target.closest('button')) return;      // стрелки слоёв и «глаз» работают как раньше
    listDrag = { li, y0: e.clientY, started: false };
  }

  function listPointerMove(e) {
    if (!listDrag) return;
    if (!listDrag.started) {
      if (Math.abs(e.clientY - listDrag.y0) < 6) return;
      listDrag.started = true;
      pushHistory();
      listDrag.li.classList.add('dragging');
      $('list').classList.add('reordering');
    }
    const ol = $('list');
    const rows = [...ol.children].filter(el => el !== listDrag.li);
    let before = null;
    for (const row of rows) {
      const r = row.getBoundingClientRect();
      if (e.clientY < r.top + r.height / 2) { before = row; break; }
    }
    if (before) ol.insertBefore(listDrag.li, before);
    else ol.appendChild(listDrag.li);
    if (e.cancelable) e.preventDefault();
  }

  function listPointerUp() {
    if (!listDrag) return;
    const { li, started } = listDrag;
    listDrag = null;
    li.classList.remove('dragging');
    $('list').classList.remove('reordering');
    if (!started) return;
    listDragTouchedAt = Date.now();
    const order = [...$('list').children].map(el => el.dataset.id).filter(Boolean);
    const byIdMap = new Map(state.items.map(it => [it.id, it]));
    const next = order.map(id => byIdMap.get(id)).filter(Boolean);
    if (next.length === state.items.length) {
      state.items = next.reverse();            // список сверху вниз -> массив снизу вверх
      render();
    }
  }

  function select(id) {
    state.selectedId = id;
    render();
  }

  function moveLayer(id, delta) {
    const i = state.items.findIndex(x => x.id === id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= state.items.length) return;
    pushHistory();
    [state.items[i], state.items[j]] = [state.items[j], state.items[i]];
    render();
  }

  /* ---------- сохранение ---------- */
  // Браузер может запретить localStorage целиком: страница открыта как файл (Safari),
  // приватный режим, выключенные данные сайтов. Тогда автосохранения нет вообще —
  // человек должен видеть это сразу, а не после «обновил, и всё сбилось».
  const storageOk = (() => {
    try { localStorage.setItem('picnicSaveProbe', '1'); localStorage.removeItem('picnicSaveProbe'); return true; }
    catch (e) { return false; }
  })();

  // Копия в проекте: страница кладёт расстановку на сервер (serve.py), чтобы она
  // переживала смену адреса превью и перезапуск песочницы, а не жила только в браузере.
  const SERVER_URL = 'api/placement';
  let serverTimer = null;
  let serverAt = null;         // когда легла копия в проект
  let serverOk = null;         // null — ещё не проверяли; false — сервер статики без сохранения
  let serverTold = false;      // уже сказали, что копия легла в файл проекта

  function scheduleServer() {
    clearTimeout(serverTimer);
    serverTimer = setTimeout(saveServer, 400);
  }

  async function saveServer() {
    serverTimer = null;
    if (!state.items.length) return;
    // На старте render() тоже просит сохранение — не надо затирать копию в проекте
    // нетронутой стартовой расстановкой, пока человек ничего не сделал.
    if (!edited && !startedFromSave) return;
    try {
      const res = await fetch(SERVER_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ v: 2, t: Date.now(), items: state.items }),
      });
      const wasOk = serverOk;
      serverOk = res.ok;
      if (res.ok) {
        const body = await res.json().catch(() => null);
        serverAt = (body && typeof body.t === 'number' && body.t) || Date.now();
        // Один раз за страницу: человек видит, что копия уже не только в браузере.
        if (!serverTold) {
          serverTold = true;
          toast('Расстановка записана в файл проекта — её больше не унесёт ни перезагрузка, ни другой браузер.');
        }
      }
      if (wasOk !== serverOk) paintSaveState();
    } catch (e) {
      if (serverOk !== false) { serverOk = false; paintSaveState(); }
    }
  }

  async function readServerSave() {
    try {
      const res = await fetch(SERVER_URL, { cache: 'no-store' });
      if (!res.ok) { serverOk = false; return null; }
      const data = await res.json();
      serverOk = true;
      const items = Array.isArray(data) ? data : (data && Array.isArray(data.items) ? data.items : null);
      if (!items || !items.length) return null;
      const t = !Array.isArray(data) && typeof data.t === 'number' ? data.t : null;
      return { items, t, fromServer: true };
    } catch (e) {
      serverOk = false;
      return null;
    }
  }

  let saveTimer = null;
  let savedAt = null;          // когда расстановка последний раз легла в браузер
  let saveWarned = false;
  let startedFromSave = false; // при открытии подхватили сейв, а не стартовую расстановку
  let edited = false;          // человек уже что-то делал (правка, отмена, загрузка JSON)

  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 200);
  }

  function save() {
    saveTimer = null;
    scheduleServer();            // копия в проект идёт параллельно и не зависит от браузера
    if (!storageOk) { paintSaveState(); return; }
    const t = Date.now();
    try {
      localStorage.setItem(LS_KEY, JSON.stringify({ v: 2, t, items: state.items }));
      savedAt = t;
    } catch (e) {
      if (!saveWarned) {
        saveWarned = true;
        toast('Браузер не даёт сохранить расстановку: ' + e.message + ' — сохрани копию кнопкой «⬇ JSON».', true);
      }
    }
    paintSaveState();
  }

  function fmtStamp(t) {
    const d = new Date(t), now = new Date();
    const hm = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
    return d.toDateString() === now.toDateString()
      ? hm
      : d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' }) + ' ' + hm;
  }

  function paintSaveState() {
    const el = $('saveState');
    if (!el) return;
    if (serverOk === true && (serverAt || edited || startedFromSave)) {
      el.textContent = '💾 сохранено в проекте' + (serverAt ? ', ' + fmtStamp(serverAt) : '');
      el.className = 'save-state ok';
      el.title = 'Расстановка лежит файлом рядом с инструментом (saved_placement.json): переживает смену адреса превью, ' +
        'перезапуск и другой браузер. Плюс копия в этом браузере. Надёжная выгрузка — «⬇ JSON» → «📋 Скопировать».';
      return;
    }
    if (!storageOk && serverOk !== true) {
      el.textContent = '💾 автосохранения нет — «⬇ JSON»';
      el.className = 'save-state bad';
      el.title = 'Браузер не даёт этой странице писать в локальное хранилище (файл вместо адреса, приватный режим, выключенные данные сайтов). Без автосохранения единственная копия — скачанный JSON.';
      return;
    }
    // Свежий адрес: только что записанная стартовая расстановка — это ещё не «сейв владельца»,
    // иначе индикатор бодро врёт «сохранено» там, где ничего не расставляли.
    if (!startedFromSave && !edited) {
      el.textContent = '💾 стартовая, правки сохранятся здесь';
      el.className = 'save-state';
    } else if (savedAt) {
      el.textContent = '💾 сохранено в браузере, ' + fmtStamp(savedAt);
      el.className = 'save-state ok';
    } else {
      el.textContent = '💾 ещё не сохранено';
      el.className = 'save-state';
    }
    el.title = 'Автосохранение живёт в этом браузере и только по этому адресу (' + location.origin + '): '
      + 'обновление страницы переживает, смену адреса, браузера или телефона — нет. Надёжная копия — «⬇ JSON».'
      + (serverOk === false ? ' Копия в проект недоступна: страница открыта не через serve.py (обычная статика).' : '');
  }

  // Не терять последнюю правку, если вкладку закрыли в те 200 мс до сохранения.
  addEventListener('pagehide', () => {
    if (saveTimer) { clearTimeout(saveTimer); save(); }
    if (serverTimer && state.items.length && navigator.sendBeacon) {
      clearTimeout(serverTimer);
      serverTimer = null;
      const body = JSON.stringify({ v: 2, t: Date.now(), items: state.items });
      try { navigator.sendBeacon(SERVER_URL, new Blob([body], { type: 'application/json' })); } catch (e) { /* уже неважно */ }
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && saveTimer) { clearTimeout(saveTimer); save(); }
  });

  // Понимает и новый формат { v, t, items }, и старый — просто массив предметов.
  function readSave() {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (!raw) return null;
      const data = JSON.parse(raw);
      const items = Array.isArray(data) ? data : (data && Array.isArray(data.items) ? data.items : null);
      if (!items || !items.length) return null;
      const t = !Array.isArray(data) && typeof data.t === 'number' ? data.t : null;
      return { items, t };
    } catch (e) { return null; }
  }

  /* ---------- миграции старых сейвов ---------- */
  function migrate(data) {
    if (!Array.isArray(data)) return [];
    const seen = new Set();
    return data.map(it => {
      const item = { ...it };
      // 2026-12-26: россыпь углей в чаше заменена ведром угля на полу.
      if (item.src === 'shards.png' || item.src === 'shards.webp') {
        item.id = 'bucket';
        item.label = 'Ведро угля';
        item.src = 'bucket.webp';
        delete item.bind;
        delete item.sy;
      }
      // 2026-12-27: гамак перерисован со столбами и лежит под новым именем —
      // старые расстановки и дефолты помнят прежний путь.
      if (item.src === 'hammock.webp' || item.src === 'hammock.png') item.src = 'hammock_poles.webp';
      // Спрайты переехали в WebP (лёгкие копии), старые сейвы помнят .png.
      if (typeof item.src === 'string' && item.src.endsWith('.png')) {
        item.src = item.src.replace(/\.png$/, '.webp');
      }
      return item;
    }).filter(item => {                      // страховка от дублей после замены углей ведром
      if (seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    });
  }

  /* ---------- стартовые данные ---------- */
  function validate(data) {
    return Array.isArray(data) && data.length && data.every(it =>
      it && typeof it.src === 'string' && it.src &&
      Number.isFinite(it.x) && Number.isFinite(it.y) && Number.isFinite(it.w) &&
      typeof it.id === 'string');
  }

  async function readDefaults() {
    // Стартовая расстановка — обычный <script> с window.PICNIC_DEFAULTS:
    // так инструмент работает и по http, и двойным щелчком по index.html
    // (fetch из file:// браузер блокирует).
    const data = window.PICNIC_DEFAULTS;
    if (!validate(data)) throw new Error('не загрузился assets/placements_default.js');
    return data.map(it => ({ ...it }));
  }

  /* ---------- уведомления ---------- */
  let toastTimer = null;
  function toast(text, isError) {
    const box = $('toast');
    box.textContent = text;
    box.classList.toggle('error', !!isError);
    box.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => box.classList.remove('show'), isError ? 9000 : 4000);
  }

  function banner(text) {
    const box = $('banner');
    box.textContent = text;
    box.classList.add('show');
  }

  function hideBanner() {
    $('banner').classList.remove('show');
  }

  /* ---------- перетаскивание и размер ---------- */
  const snapValue = v => ($('chkSnap').checked ? Math.round(v / 10) * 10 : Math.round(v));

  let drag = null;

  itemsBox.addEventListener('pointerdown', e => {
    const target = e.target;
    const wrap = target.closest('.item');
    if (!wrap) return;
    const it = byId(wrap.dataset.id);
    if (!it) return;
    select(it.id);
    pushHistory();
    const isHandle = target.classList.contains('handle');
    drag = {
      id: it.id,
      mode: isHandle ? 'resize' : 'move',
      x0: e.clientX,
      y0: e.clientY,
      ix: it.x,
      iy: it.y,
      iw: it.w,
      before: snapshot(),
      kids: childrenOf(it.id).length ? snapshotKids(it) : null,
    };
    if (e.pointerId !== undefined && itemsBox.setPointerCapture) {
      try { itemsBox.setPointerCapture(e.pointerId); } catch (_) { /* не критично */ }
    }
    e.preventDefault();
  });

  /* ---------- панорама фона и щипок двумя пальцами ---------- */
  const active = new Map();          // pointerId -> точка относительно окна сцены
  let pan = null, pinch = null;
  const pid = e => (e.pointerId === undefined ? 'mouse' : e.pointerId);
  const localPoint = e => {
    const r = scaler.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const midOf = pts => ({ x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 });
  const distOf = pts => Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;

  function startPinch() {
    drag = null;                     // двумя пальцами двигаем картинку, а не предмет
    pan = null;
    scaler.classList.remove('panning');
    const pts = [...active.values()];
    const s1 = view.base * view.zoom;
    const { w, h } = viewport();
    const x1 = (w - WORLD_W * s1) / 2 + view.panX;
    const y1 = (h - WORLD_H * s1) / 2 + view.panY;
    const mid = midOf(pts);
    pinch = {
      dist: distOf(pts),
      zoom: view.zoom,
      world: { x: (mid.x - x1) / s1, y: (mid.y - y1) / s1 },
    };
  }

  function updatePinch() {
    const pts = [...active.values()];
    if (!pinch || pts.length < 2) return;
    const mid = midOf(pts);
    const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, pinch.zoom * (distOf(pts) / pinch.dist)));
    const { w, h } = viewport();
    const s2 = view.base * zoom;
    view.zoom = zoom;
    view.panX = mid.x - pinch.world.x * s2 - (w - WORLD_W * s2) / 2;
    view.panY = mid.y - pinch.world.y * s2 - (h - WORLD_H * s2) / 2;
    applyView();
  }

  scaler.addEventListener('pointerdown', e => {
    active.set(pid(e), localPoint(e));
    if (active.size === 2) { startPinch(); return; }
    if (e.target.closest('.item')) return;   // по предмету работает своё перетаскивание
    pan = { x: e.clientX, y: e.clientY, panX: view.panX, panY: view.panY, moved: false };
    scaler.classList.add('panning');
    e.preventDefault();
  });

  addEventListener('pointermove', e => {
    const id = pid(e);
    if (active.has(id)) active.set(id, localPoint(e));
    if (pinch && active.size >= 2) { updatePinch(); return; }
    if (pan) {
      if (!pan.moved && Math.abs(e.clientX - pan.x) + Math.abs(e.clientY - pan.y) > 3) pan.moved = true;
      view.panX = pan.panX + (e.clientX - pan.x);
      view.panY = pan.panY + (e.clientY - pan.y);
      applyView();
      return;
    }
    if (!drag) return;
    const it = byId(drag.id);
    if (!it) return;
    const dx = (e.clientX - drag.x0) / state.scale;
    const dy = (e.clientY - drag.y0) / state.scale;
    if (drag.mode === 'move') {
      it.x = snapValue(drag.ix + dx);
      it.y = snapValue(drag.iy + dy);
    } else {
      it.w = Math.max(8, snapValue(drag.iw + dx));
    }
    if (drag.kids) applyKids(drag.kids, it);
    paintItem(it);
    childrenOf(it.id).forEach(paintItem);
    syncPanel();
  });

  function endDrag() {
    if (!drag) return;
    const same = drag.before === snapshot();
    if (same && past.length && past[past.length - 1] === drag.before) past.pop();
    drag = null;
    syncUndo();
    scheduleSave();
  }

  function releasePointer(e) {
    active.delete(pid(e));
    if (active.size < 2) pinch = null;
    if (active.size === 0) {
      // Щёлкнули по заднику, не сдвинув сцену — снимаем выделение.
      if (pan && !pan.moved && state.selectedId) select(null);
      pan = null;
      scaler.classList.remove('panning');
    }
    endDrag();
  }
  addEventListener('pointerup', releasePointer);
  addEventListener('pointercancel', releasePointer);

  addEventListener('keydown', e => {
    const target = e.target;
    const typing = target && target.matches && target.matches('input, textarea, select');
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo(); else undo();
      return;
    }
    if (typing) return;
    if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomBy(ZOOM_STEP); return; }
    if (e.key === '-' || e.key === '_') { e.preventDefault(); zoomBy(1 / ZOOM_STEP); return; }
    if (e.key === '0') { e.preventDefault(); resetView(); return; }
    if (e.key.toLowerCase() === 'f' && state.selectedId) { e.preventDefault(); focusOn(state.selectedId); return; }
    const it = byId(state.selectedId);
    if (!it) return;
    const step = e.shiftKey ? 10 : 1;
    let used = true;
    if (e.key === 'ArrowLeft') it.x -= step;
    else if (e.key === 'ArrowRight') it.x += step;
    else if (e.key === 'ArrowUp') it.y -= step;
    else if (e.key === 'ArrowDown') it.y += step;
    else used = false;
    if (!used) return;
    e.preventDefault();
    const kids = childrenOf(it.id).length ? snapshotKids(it) : null;
    if (kids) applyKids(kids, it);
    render();
  });

  /* ---------- зум: кнопки, колесо, двойной клик ---------- */
  $('btnZoomIn').addEventListener('click', () => zoomBy(ZOOM_STEP));
  $('btnZoomOut').addEventListener('click', () => zoomBy(1 / ZOOM_STEP));
  $('btnZoomFit').addEventListener('click', resetView);

  scaler.addEventListener('wheel', e => {
    e.preventDefault();
    const p = localPoint(e);
    zoomBy(e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP, p.x, p.y);
  }, { passive: false });

  scaler.addEventListener('dblclick', e => {
    const p = localPoint(e);
    zoomBy(e.shiftKey ? 1 / ZOOM_STEP : ZOOM_STEP, p.x, p.y);
  });

  /* ---------- панель ---------- */
  const panel = $('panel');
  const isUndoButton = e => e.target.closest && e.target.closest('#btnUndo, #btnRedo');
  panel.addEventListener('pointerdown', e => { if (!isUndoButton(e)) pushHistory(); });
  panel.addEventListener('focusin', e => { if (!isUndoButton(e)) pushHistory(); });

  const withSelected = fn => {
    const it = byId(state.selectedId);
    if (it) fn(it);
  };

  $('inW').addEventListener('input', e => withSelected(it => withKids(it, () => { it.w = +e.target.value; })));
  $('numW').addEventListener('change', e => withSelected(it => withKids(it, () => { it.w = Math.max(8, +e.target.value || it.w); })));
  $('numX').addEventListener('change', e => withSelected(it => withKids(it, () => { it.x = +e.target.value || 0; })));
  $('numY').addEventListener('change', e => withSelected(it => withKids(it, () => { it.y = +e.target.value || 0; })));
  $('inSY').addEventListener('input', e => withSelected(it => withKids(it, () => { it.sy = +e.target.value / 100; })));

  $('btnFlip').addEventListener('click', () => withSelected(it => {
    pushHistory();
    it.flip = !it.flip;
    render();
  }));

  $('btnHide').addEventListener('click', () => withSelected(it => {
    pushHistory();
    it.hidden = !it.hidden;
    render();
  }));

  $('btnFocus').addEventListener('click', () => { if (state.selectedId) focusOn(state.selectedId); });
  $('btnUp').addEventListener('click', () => { if (state.selectedId) moveLayer(state.selectedId, 1); });
  $('btnDown').addEventListener('click', () => { if (state.selectedId) moveLayer(state.selectedId, -1); });
  $('chkGrid').addEventListener('change', e => { $('grid').style.display = e.target.checked ? 'block' : 'none'; });
  $('chkAnim').checked = animOn;
  document.documentElement.dataset.picnicAnim = animOn ? 'on' : 'off';
  $('chkAnim').addEventListener('change', e => {
    animOn = e.target.checked;
    document.documentElement.dataset.picnicAnim = animOn ? 'on' : 'off';
    try { localStorage.setItem(ANIM_KEY, animOn ? '1' : '0'); } catch (err) { /* режим без хранилища */ }
    render();
  });
  addEventListener('pointerdown', listPointerDown);
  addEventListener('pointermove', listPointerMove, { passive: false });
  addEventListener('pointerup', listPointerUp);
  addEventListener('pointercancel', listPointerUp);
  addEventListener('keydown', e => {
    if (e.key === 'Escape' && state.selectedId) { e.preventDefault(); select(null); }
  });
  document.addEventListener('visibilitychange', syncAnimPause);
  $('btnUndo').addEventListener('click', undo);
  $('btnRedo').addEventListener('click', redo);

  /* ---------- файлы: скачать / загрузить / сбросить / PNG ---------- */
  function download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  // Скачивание может быть заблокировано (превью в iframe, «не спрашивать про загрузки»):
  // поэтому копия расстановки — это в первую очередь ТЕКСТ, который человек копирует сам,
  // а файл — необязательный бонус. Молчаливое «скачал» больше не врём.
  function jsonName() {
    // Дата в имени: несколько копий не затирают друг друга, видно, какая свежее.
    const d = new Date();
    const pad = n => String(n).padStart(2, '0');
    return `picnic_placement_${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
      `_${pad(d.getHours())}${pad(d.getMinutes())}.json`;
  }

  function openJsonPanel() {
    $('jsonOut').value = JSON.stringify(state.items, null, 1);
    $('jsonPanel').hidden = false;
    $('jsonOut').scrollTop = 0;
    $('btnCopyJson').focus();
  }

  function closeJsonPanel() { $('jsonPanel').hidden = true; }

  $('btnJson').addEventListener('click', openJsonPanel);
  $('btnCloseJson').addEventListener('click', closeJsonPanel);
  $('jsonPanel').addEventListener('click', e => { if (e.target === $('jsonPanel')) closeJsonPanel(); });

  $('btnCopyJson').addEventListener('click', async () => {
    const out = $('jsonOut');
    out.value = JSON.stringify(state.items, null, 1);
    let copied = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(out.value);
        copied = true;
      }
    } catch (e) { copied = false; }
    if (!copied) {
      out.focus();
      out.select();
      try { copied = document.execCommand('copy'); } catch (e) { copied = false; }
    }
    if (copied) {
      out.blur();            // снимаем выделение, чтобы случайный клик его не сбил
      toast('Скопировал в буфер — вставляй в заметки или в чат (Ctrl+V).');
    } else {
      out.focus();
      out.select();
      toast('Браузер не дал скопировать сам — текст выделен, нажми Ctrl+C (⌘C), чтобы забрать его.', true);
    }
  });

  $('btnDownloadJson').addEventListener('click', () => {
    try {
      download(new Blob([JSON.stringify(state.items, null, 1)], { type: 'application/json' }), jsonName());
      toast('Файл отдан браузеру. Если в загрузках пусто — превью блокирует скачивание: копируй текст кнопкой «📋 Скопировать».');
    } catch (e) {
      toast('Не удалось отдать файл: ' + e.message + ' — копируй текст кнопкой «📋 Скопировать».', true);
    }
  });

  // Своими руками сделать текущую расстановку стартовой: скачать готовый
  // assets/placements_default.js и положить его на место — без агента и без правок руками.
  $('btnDefaults').addEventListener('click', () => {
    const head = '// Стартовая расстановка «Пикника в ангаре» — исходник для кнопки «↺ Сброс».\n' +
      '// Выгружено из инструмента ' + new Date().toLocaleString('ru-RU') + '.\n' +
      '// Чтобы эта расстановка стала стартовой, замени этим файлом assets/placements_default.js.\n' +
      'window.PICNIC_DEFAULTS = [\n';
    const body = state.items.map(it => '  ' + JSON.stringify(it)).join(',\n');
    try {
      download(new Blob([head + body + '\n];\n'], { type: 'text/javascript' }), 'placements_default.js');
      toast('placements_default.js отдан браузеру. Если файл не появился — превью блокирует скачивание: скажи агенту, он выгрузит сам.');
    } catch (e) {
      toast('Не удалось скачать файл: ' + e.message, true);
    }
  });

  async function applyJsonText(text) {
    let data;
    try { data = JSON.parse(text); }
    catch (err) { toast('Это не JSON: ' + err.message, true); return; }
    if (!validate(data)) { toast('JSON не похож на расстановку пикника', true); return; }
    const items = migrate(data);
    pushHistory();
    state.items = items;
    state.selectedId = null;
    const bad = await preload(items.map(i => i.src));
    render();
    fit();
    if (bad.length) banner('Не загрузились спрайты: ' + bad.join(', '));
    else hideBanner();
    $('jsonIn').value = '';
    closeJsonPanel();
    toast('Расстановка загружена: ' + items.length + ' предметов.');
  }

  function wireJsonFile(input) {
    $(input).addEventListener('change', e => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      file.text()
        .then(applyJsonText)
        .catch(err => toast('Не удалось прочитать файл: ' + err.message, true));
    });
  }

  // Вставка текстом — главный путь, когда скачивание/выбор файла в превью недоступны
  $('btnApplyJson').addEventListener('click', () => {
    const text = $('jsonIn').value.trim();
    if (!text) { toast('Сначала вставь JSON в поле выше.', true); return; }
    applyJsonText(text);
  });
  wireJsonFile('fileJson');
  wireJsonFile('fileJson2');

  $('btnReset').addEventListener('click', async () => {
    if (!confirm('Вернуть исходную расстановку? Текущую можно сначала сохранить кнопкой «⬇ JSON».')) return;
    try {
      const data = await readDefaults();
      const items = migrate(data);
      pushHistory();
      state.items = items;
      state.selectedId = null;
      const bad = await preload(items.map(i => i.src));
      localStorage.removeItem(LS_KEY);
      savedAt = null;
      startedFromSave = false;
      render();
      fit();
      if (bad.length) banner('Сброс неполный, не хватает спрайтов: ' + bad.join(', '));
      else hideBanner();
      toast('Вернул исходную расстановку');
    } catch (err) {
      toast('Не удалось вернуть исходную расстановку: ' + err.message, true);
    }
  });

  async function drawToCanvas() {
    const canvas = document.createElement('canvas');
    canvas.width = WORLD_W;
    canvas.height = WORLD_H;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas недоступен в этом браузере');
    const bg = await ensureImage('bg.jpg').ready;
    ctx.drawImage(bg, 0, 0, WORLD_W, WORLD_H);
    for (const it of state.items) {
      if (it.hidden) continue;
      let im;
      try { im = await ensureImage(it.src).ready; }
      catch (err) { throw new Error(`спрайт «${it.label}» (${it.src}) не загрузился`); }
      if (!im.naturalWidth) throw new Error(`спрайт «${it.label}» пустой`);
      const fullH = it.w * im.naturalHeight / im.naturalWidth;
      const h = fullH * (it.sy || 1);
      const dy = it.y + (fullH - h);
      ctx.save();
      if (it.flip) {
        ctx.translate(it.x + it.w, dy);
        ctx.scale(-1, 1);
        ctx.drawImage(im, 0, 0, it.w, h);
      } else {
        ctx.drawImage(im, it.x, dy, it.w, h);
      }
      ctx.restore();
    }
    return canvas;
  }

  $('btnPng').addEventListener('click', async () => {
    const btn = $('btnPng');
    btn.disabled = true;
    btn.textContent = '… собираю';
    try {
      const canvas = await drawToCanvas();
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('браузер не отдал PNG (canvas.toBlob вернул пусто)');
      download(blob, 'picnic_mockup.png');
      toast('PNG 768×1376 отдан браузеру. Если в загрузках пусто — превью блокирует скачивание: открой страницу по прямой ссылке.');
    } catch (err) {
      toast('PNG не собрался: ' + err.message, true);
    } finally {
      btn.disabled = false;
      btn.textContent = '⬇ PNG';
    }
  });

  /* ---------- старт ---------- */
  function setBoot(text) {
    const box = $('boot');
    if (!box) return;
    if (text === null) { box.classList.remove('show'); return; }
    $('bootText').textContent = text;
    box.classList.add('show');
  }

  async function main() {
    // Сначала спрашиваем проект: копия в браузере живёт по одному адресу, копия в проекте — всегда.
    const project = await readServerSave();
    let saved = readSave();
    let fromProject = false;
    if (project) {
      // Проект — главный источник: видимостью предметов и расстановкой рулят
      // через серверный файл (агент ставит «принятые + текущий» набор), а копия
      // в браузере — лишь запасной вариант без сервера. Раньше побеждала более
      // свежая метка, и браузерная копия вечно перебивала серверную.
      saved = project;
      fromProject = true;
    }
    let data = saved ? saved.items : null;
    if (!data) {
      try {
        data = await readDefaults();
      } catch (err) {
        data = [];
        banner('Стартовая расстановка не загрузилась (' + err.message + '). ' +
          'Проверь, что рядом лежит assets/placements_default.js.');
      }
    }
    state.items = migrate(data);

    const srcs = ['bg.jpg', ...state.items.map(i => i.src)];
    if (animOn && state.items.some(i => i.src === 'fan.webp')) {
      srcs.push('fan_tower.webp', 'fan_blades.webp', 'fan_hub.webp');
    }
    setBoot(`Загружаю спрайты 0/${new Set(srcs).size}…`);
    const bad = await preload(srcs, (done, total) => setBoot(`Загружаю спрайты ${done}/${total}…`));
    setBoot(null);

    if (bad.length) {
      banner('Не загрузились файлы: ' + bad.join(', ') +
        ' — этих предметов не будет видно, и PNG соберётся без них. Перезагрузи страницу после починки assets/.');
    }

    fit();
    render();
    syncUndo();

    if (!storageOk && serverOk !== true) {
      banner('Автосохранения нет: браузер не даёт этой странице писать в локальное хранилище ' +
        '(файл вместо адреса, приватный режим, выключенные данные сайтов). Расстановка проживёт ' +
        'только до закрытия вкладки — скачивай её кнопкой «⬇ JSON» и возвращай кнопкой «⬆ JSON».');
    }
    startedFromSave = !!saved;
    // Расстановка пришла из браузера — сразу кладём её в проект, не дожидаясь правки:
    // иначе смена адреса превью снова всё унесёт. Если сервер только раздаёт файлы, POST молча
    // провалится, и подпись честно скажет, что копия одна — в браузере.
    if (saved && !fromProject) saveServer();
    if (saved) {
      if (fromProject) { serverAt = saved.t; } else { savedAt = saved.t; }
      paintSaveState();
      toast(fromProject
        ? 'Загрузил твою расстановку из проекта' + (saved.t ? ' (сохранена ' + fmtStamp(saved.t) + ')' : '')
        : 'Загрузил твою расстановку из браузера' + (saved.t ? ' (сохранена ' + fmtStamp(saved.t) + ')' : ''));
    } else {
      paintSaveState();
    }
  }

  main().catch(err => {
    setBoot(null);
    banner('Инструмент не запустился: ' + err.message);
    console.error(err);
  });
})();
