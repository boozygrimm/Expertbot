// Стартовая расстановка «Пикника в ангаре» — исходник для кнопки «↺ Сброс».
// Выгружено из инструмента 27.12.2026 владельцем: вторая версия — он подвинул мангал,
// ведро угля, решётку, чайник, шампуры и дымник, и подтянул их масштаб.
// Чтобы эта расстановка стала стартовой, замени этим файлом assets/placements_default.js.
window.PICNIC_DEFAULTS = [
  {"id": "sun", "label": "Солнечный диск", "src": "sun.webp", "x": 296, "y": 16, "w": 175, "flip": false},
  {"id": "fan", "label": "Вентилятор", "src": "fan.webp", "x": 507, "y": 225, "w": 104, "flip": false},
  {"id": "hammock", "label": "Гамак", "src": "hammock_poles.webp", "x": 433, "y": 1021, "w": 184, "flip": false},
  {"id": "backchair", "label": "Стул задний", "src": "chair.webp", "x": 249, "y": 1110, "w": 80, "flip": true},
  {"id": "frontchair", "label": "Стул передний", "src": "chair.webp", "x": 140, "y": 1103, "w": 93, "flip": false},
  {"id": "table", "label": "Стол", "src": "table.webp", "x": 179, "y": 1114, "w": 121, "flip": false, "sy": 0.82},
  {"id": "canopy", "label": "Навес", "src": "canopy.webp", "x": 101, "y": 985, "w": 251, "flip": false, "hidden": false, "sy": 1.12},
  {"id": "washbasin", "label": "Рукомойник", "src": "washbasin.webp", "x": 101, "y": 1144, "w": 65, "flip": false, "hidden": false},
  {"id": "icebox", "label": "Ледяной ящик", "src": "icebox.webp", "x": 134, "y": 1247, "w": 85, "flip": false, "sy": 1.1, "hidden": false},
  {"id": "jar", "label": "Банка корнишонов", "src": "jar.webp", "x": 179, "y": 1214, "w": 21, "flip": false, "sy": 1.17},
  {"id": "jug", "label": "Кувшин кваса", "src": "jug.webp", "x": 147, "y": 1218, "w": 23, "flip": false},
  {"id": "pile", "label": "Поленница", "src": "pile.webp", "x": 528, "y": 1200, "w": 113, "flip": false, "hidden": false, "sy": 1.44},
  {"id": "moss", "label": "Огненный мох", "src": "moss.webp", "x": 550, "y": 1165, "w": 73, "flip": false, "hidden": false},
  {"id": "stand", "label": "Мангал (стойка с углями)", "src": "stand.webp", "x": 344, "y": 1160, "w": 113, "flip": false, "hidden": false},
  {"id": "bucket", "label": "Ведро угля", "src": "bucket.webp", "x": 474, "y": 1199, "w": 33, "flip": false},
  {"id": "grate", "label": "Решётка", "src": "grate.webp", "x": 348.52, "y": 1165.2733333333335, "w": 106.97333333333334, "flip": false, "bind": "stand"},
  {"id": "kettle", "label": "Чайник", "src": "kettle.webp", "x": 413, "y": 1136, "w": 33.14666666666667, "flip": false, "bind": "stand"},
  {"id": "skewers", "label": "Шампуры", "src": "skewers.webp", "x": 347, "y": 1160, "w": 112, "flip": false, "bind": "stand", "sy": 0.9},
  {"id": "smoke_cap", "label": "Дымник", "src": "smoke.webp", "x": 339, "y": 1025, "w": 120.53333333333333, "flip": false, "bind": "stand", "sy": 0.97, "hidden": false},
  {"id": "bellows", "label": "Мехи", "src": "bellows.webp", "x": 333, "y": 717, "w": 69, "flip": false, "hidden": false},
  {"id": "bidon", "label": "Бидон", "src": "bidon.webp", "x": 54, "y": 1203, "w": 33, "flip": false},
  {"id": "crate", "label": "Ящик для снеди", "src": "crate.webp", "x": 667, "y": 1227, "w": 94, "flip": true},
  {"id": "stones", "label": "Камни-валуны", "src": "stones.webp", "x": 64, "y": 1286, "w": 640, "flip": false}
];
