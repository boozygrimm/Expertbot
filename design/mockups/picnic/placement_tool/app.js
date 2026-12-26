const WORLD_W = 768, WORLD_H = 1376, LS_KEY = 'picnicPlacementV10';
const ASSET_Q = '?v=15';
const $ = id => document.getElementById(id);
const wrap = $('stageWrap'), scaler = $('scaler'), world = $('world'), itemsBox = $('items');
let items = [], selectedId = null, scale = 1;
const byId = id => items.find(i => i.id === id);
const imgCache = {};
function loadImg(src) {
  if (!imgCache[src]) { const im = new Image(); im.src = 'assets/' + src + ASSET_Q; imgCache[src] = im; }
  return imgCache[src];
}
function fit() {
  const r = wrap.getBoundingClientRect();
  scale = Math.min((r.width - 24) / WORLD_W, (r.height - 56) / WORLD_H);
  scaler.style.width = WORLD_W * scale + 'px';
  scaler.style.height = WORLD_H * scale + 'px';
  world.style.transform = `scale(${scale})`;
}
addEventListener('resize', fit);

function snap(v) { return $('chkSnap').checked ? Math.round(v / 10) * 10 : Math.round(v); }

/* --- привязка к мангалу: привязанные предметы едут за стойкой --- */
const aspects = {};
function trackAspect(src) {
  const im = loadImg(src);
  const f = () => { if (im.naturalWidth) aspects[src] = im.naturalHeight / im.naturalWidth; };
  im.addEventListener('load', f); if (im.complete && im.naturalWidth) f();
}
function rectOf(it) { const a = aspects[it.src] || 1; return { x: it.x, y: it.y, w: it.w, h: it.w * a * (it.sy || 1) }; }
function childrenOf(pid) { return items.filter(i => i.bind === pid); }
function snapshot(parent) {
  const r = rectOf(parent);
  return { kids: childrenOf(parent.id).map(k => ({ id: k.id, relX: (k.x - r.x) / r.w, relY: (k.y - r.y) / r.h, relW: k.w / r.w })) };
}
function applyKids(snap, parent) {
  const nr = rectOf(parent);
  snap.kids.forEach(s2 => {
    const k = byId(s2.id); if (!k) return;
    k.x = nr.x + s2.relX * nr.w; k.y = nr.y + s2.relY * nr.h; k.w = Math.max(5, s2.relW * nr.w);
  });
}
function paintItem(it) {
  const el = itemsBox.querySelector(`.item[data-id="${it.id}"]`);
  if (el) { el.style.left = it.x + 'px'; el.style.top = it.y + 'px'; el.style.width = it.w + 'px'; }
}
function withKids(it, fn) {
  const snap = childrenOf(it.id).length ? snapshot(it) : null;
  fn(); if (snap) applyKids(snap, it); render();
}

function render() {
  itemsBox.innerHTML = '';
  items.forEach(it => {
    if (it.hidden) return;
    const el = document.createElement('div');
    el.className = 'item' + (it.id === selectedId ? ' selected' : '');
    el.dataset.id = it.id;
    el.style.left = it.x + 'px'; el.style.top = it.y + 'px'; el.style.width = it.w + 'px';
    el.style.zIndex = items.indexOf(it) + 1;
    const img = loadImg(it.src);
    img.dataset.id = it.id;
    const im = document.createElement('img');
    im.src = 'assets/' + it.src + ASSET_Q; im.alt = it.label; im.draggable = false;
    im.style.transformOrigin = 'bottom center'; im.style.transform = `scaleX(${it.flip ? -1 : 1}) scaleY(${it.sy || 1})`;
    el.appendChild(im);
    const h = document.createElement('div');
    h.className = 'handle'; h.dataset.id = it.id; h.title = 'Тяни для размера';
    el.appendChild(h);
    itemsBox.appendChild(el);
  });
  renderList(); syncPanel(); save();
}
function renderList() {
  const ol = $('list'); ol.innerHTML = '';
  [...items].reverse().forEach(it => {
    const li = document.createElement('li');
    if (it.id === selectedId) li.className = 'sel';
    if (it.hidden) li.classList.add('hidden');
    li.innerHTML = `<span class="nm">${it.label}</span>`;
    const up = document.createElement('button'); up.textContent = '▲'; up.title = 'Слой выше';
    up.onclick = e => { e.stopPropagation(); moveLayer(it.id, 1); };
    const dn = document.createElement('button'); dn.textContent = '▼'; dn.title = 'Слой ниже';
    dn.onclick = e => { e.stopPropagation(); moveLayer(it.id, -1); };
    const eye = document.createElement('button'); eye.textContent = it.hidden ? '—' : '👁'; eye.title = 'Показать/спрятать';
    eye.onclick = e => { e.stopPropagation(); it.hidden = !it.hidden; render(); };
    li.append(up, dn, eye);
    li.onclick = () => { select(it.id); };
    ol.appendChild(li);
  });
}
function syncPanel() {
  const it = byId(selectedId);
  $('selName').textContent = it ? it.label : '— ничего не выбрано';
  $('inW').value = it ? it.w : 100; $('numW').value = it ? Math.round(it.w) : '';
  $('numX').value = it ? Math.round(it.x) : ''; $('numY').value = it ? Math.round(it.y) : '';
  $('inSY').value = it ? Math.round((it.sy || 1) * 100) : 100;
  const bn = $('bindNote');
  if (bn) bn.textContent = !it ? '' : it.bind ? `Привязан к мангалу: едет и растёт вместе с ним автоматически.` : childrenOf(it.id).length ? `Мангал привязывает: ${childrenOf(it.id).map(c => c.label).join(', ')} — едут за ним автоматически.` : '';
}
function select(id) { selectedId = id; render(); }
function moveLayer(id, d) {
  const i = items.findIndex(x => x.id === id), j = i + d;
  if (i < 0 || j < 0 || j >= items.length) return;
  [items[i], items[j]] = [items[j], items[i]]; render();
}
function save() { try { localStorage.setItem(LS_KEY, JSON.stringify(items)); } catch (e) {} }

/* --- перетаскивание и resize --- */
let drag = null;
itemsBox.addEventListener('pointerdown', e => {
  const handle = e.target.classList.contains('handle');
  const el = e.target.closest('.item'); if (!el) return;
  const it = byId(el.dataset.id); if (!it) return;
  select(it.id);
  drag = { id: it.id, mode: handle ? 'resize' : 'move', x0: e.clientX, y0: e.clientY, ix: it.x, iy: it.y, iw: it.w, snap: childrenOf(it.id).length ? snapshot(it) : null };
  e.preventDefault();
});
addEventListener('pointermove', e => {
  if (!drag) return;
  const it = byId(drag.id); if (!it) return;
  const dx = (e.clientX - drag.x0) / scale, dy = (e.clientY - drag.y0) / scale;
  if (drag.mode === 'move') { it.x = snap(drag.ix + dx); it.y = snap(drag.iy + dy); }
  else { it.w = Math.max(8, snap(drag.iw + dx)); }
  if (drag.snap) applyKids(drag.snap, it);
  paintItem(it); childrenOf(it.id).forEach(paintItem);
  syncPanel();
});
addEventListener('pointerup', () => { if (drag) { drag = null; save(); } });
addEventListener('keydown', e => {
  if (e.target.matches('input,textarea')) return;
  const it = byId(selectedId); if (!it) return;
  const snapK = childrenOf(it.id).length ? snapshot(it) : null;
  const step = e.shiftKey ? 10 : 1; let used = true;
  if (e.key === 'ArrowLeft') it.x -= step;
  else if (e.key === 'ArrowRight') it.x += step;
  else if (e.key === 'ArrowUp') it.y -= step;
  else if (e.key === 'ArrowDown') it.y += step;
  else used = false;
  if (used) { if (snapK) applyKids(snapK, it); e.preventDefault(); render(); }
});

/* --- панель --- */
$('inW').oninput = e => { const it = byId(selectedId); if (it) withKids(it, () => { it.w = +e.target.value; }); };
$('numW').onchange = e => { const it = byId(selectedId); if (it) withKids(it, () => { it.w = Math.max(8, +e.target.value || it.w); }); };
$('numX').onchange = e => { const it = byId(selectedId); if (it) withKids(it, () => { it.x = +e.target.value || 0; }); };
$('numY').onchange = e => { const it = byId(selectedId); if (it) withKids(it, () => { it.y = +e.target.value || 0; }); };
$('inSY').oninput = e => { const it = byId(selectedId); if (it) withKids(it, () => { it.sy = +e.target.value / 100; }); };
$('btnFlip').onclick = () => { const it = byId(selectedId); if (it) { it.flip = !it.flip; render(); } };
$('btnUp').onclick = () => selectedId && moveLayer(selectedId, 1);
$('btnDown').onclick = () => selectedId && moveLayer(selectedId, -1);
$('btnHide').onclick = () => { const it = byId(selectedId); if (it) { it.hidden = !it.hidden; render(); } };
$('chkGrid').onchange = e => { $('grid').style.display = e.target.checked ? 'block' : 'none'; };

/* --- экспорт/импорт/сброс --- */
function download(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
$('btnJson').onclick = () => download(new Blob([JSON.stringify(items, null, 1)], { type: 'application/json' }), 'picnic_placement.json');
$('fileJson').onchange = e => {
  const f = e.target.files[0]; if (!f) return;
  f.text().then(t => {
    const data = JSON.parse(t);
    if (!Array.isArray(data) || !data.every(i => i.src && isFinite(i.x) && isFinite(i.y) && isFinite(i.w))) { alert('JSON не похож на расстановку пикника'); return; }
    items = data; selectedId = null; render();
  }).catch(() => alert('Не удалось прочитать JSON'));
  e.target.value = '';
};
$('btnReset').onclick = async () => {
  if (!confirm('Вернуть исходную расстановку? Ваша текущая потеряется в браузере (сначала можно скачать JSON).')) return;
  localStorage.removeItem(LS_KEY);
  items = await (await fetch('assets/placements_default.json?v=13', { cache: 'no-store' })).json();
  selectedId = null; render();
};
$('btnPng').onclick = async () => {
  const cv = document.createElement('canvas'); cv.width = WORLD_W; cv.height = WORLD_H;
  const ctx = cv.getContext('2d');
  const bg = await loadImgAsync('assets/bg.jpg'); ctx.drawImage(bg, 0, 0, WORLD_W, WORLD_H);
  for (const it of items) {
    if (it.hidden) continue;
    const im = await loadImgAsync('assets/' + it.src + ASSET_Q);
    const fullH = it.w * im.naturalHeight / im.naturalWidth;
    const h = fullH * (it.sy || 1), dy = it.y + (fullH - h);
    ctx.save();
    if (it.flip) { ctx.translate(it.x + it.w, dy); ctx.scale(-1, 1); ctx.drawImage(im, 0, 0, it.w, h); }
    else ctx.drawImage(im, it.x, dy, it.w, h);
    ctx.restore();
  }
  cv.toBlob(b => download(b, 'picnic_mockup.png'), 'image/png');
};
function loadImgAsync(src) {
  return new Promise(res => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(im); im.src = src; });
}

/* --- старт --- */
(async function init() {
  let data = null;
  try { data = JSON.parse(localStorage.getItem(LS_KEY)); } catch (e) {}
  if (!Array.isArray(data) || !data.length) {
    data = await (await fetch('assets/placements_default.json?v=13', { cache: 'no-store' })).json();
  }
  // миграция старого сейва: угли в чаше заменены ведром угля на полу рядом с мангалом (решение владельца 2026-12-26)
  if (Array.isArray(data)) data.forEach(it => { if (it.src === 'shards.png') { it.id = 'bucket'; it.label = 'Ведро угля'; it.src = 'bucket.png'; delete it.bind; delete it.sy; } });
  items = data; items.forEach(it => trackAspect(it.src)); fit(); render();
})();
