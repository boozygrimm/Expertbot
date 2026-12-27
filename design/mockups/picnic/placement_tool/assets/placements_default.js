// Стартовая расстановка «Пикника в ангаре» — исходник для кнопки «↺ Сброс».
// Правится руками или заменяется целиком: «⬇ JSON» в инструменте → этот файл.
// Спрайты — лёгкие WebP-копии в assets/ (исходные PNG — assets/source/, make_webp.py).
window.PICNIC_DEFAULTS = [
  {"id": "sun", "label": "Солнечный диск", "src": "sun.webp", "x": 296, "y": 16, "w": 175, "flip": false},
  {"id": "fan", "label": "Вентилятор", "src": "fan.webp", "x": 537, "y": 225, "w": 104, "flip": false},
  {"id": "hammock", "label": "Гамак", "src": "hammock_poles.webp", "x": 532, "y": 986, "w": 195, "flip": false},
  {"id": "washbasin", "label": "Рукомойник", "src": "washbasin.webp", "x": 64, "y": 1123, "w": 65, "flip": false},
  {"id": "backchair", "label": "Стул задний", "src": "chair.webp", "x": 254, "y": 1098, "w": 85, "flip": true},
  {"id": "icebox", "label": "Ледяной ящик", "src": "icebox.webp", "x": 112, "y": 1184, "w": 80, "flip": false},
  {"id": "table", "label": "Стол", "src": "table.webp", "x": 170, "y": 1069, "w": 140, "flip": false},
  {"id": "jug", "label": "Кувшин кваса", "src": "jug.webp", "x": 193, "y": 1076, "w": 28, "flip": false},
  {"id": "jar", "label": "Банка корнишонов", "src": "jar.webp", "x": 258, "y": 1082, "w": 21, "flip": false},
  {"id": "canopy", "label": "Навес", "src": "canopy.webp", "x": 76, "y": 950, "w": 300, "flip": false},
  {"id": "pile", "label": "Поленница", "src": "pile.webp", "x": 502, "y": 1136, "w": 175, "flip": false},
  {"id": "moss", "label": "Огненный мох", "src": "moss.webp", "x": 524, "y": 1111, "w": 115, "flip": false},
  {"id": "stand", "label": "Мангал (стойка с углями)", "src": "stand.webp", "x": 301, "y": 1073, "w": 150, "flip": false},
  {"id": "bucket", "label": "Ведро угля", "src": "bucket.webp", "x": 200, "y": 1082, "w": 92, "flip": false},
  {"id": "grate", "label": "Решётка", "src": "grate.webp", "x": 307, "y": 1080, "w": 142, "flip": false, "bind": "stand"},
  {"id": "skewers", "label": "Шампуры", "src": "skewers.webp", "x": 275, "y": 1063, "w": 205, "flip": false, "bind": "stand"},
  {"id": "kettle", "label": "Чайник", "src": "kettle.webp", "x": 430, "y": 1047, "w": 44, "flip": false, "bind": "stand"},
  {"id": "smoke_cap", "label": "Дымник", "src": "smoke.webp", "x": 296, "y": 901, "w": 160, "flip": false, "bind": "stand"},
  {"id": "bellows", "label": "Мехи", "src": "bellows.webp", "x": 420, "y": 1129, "w": 136, "flip": false},
  {"id": "bidon", "label": "Бидон", "src": "bidon.webp", "x": 72, "y": 1176, "w": 33, "flip": false},
  {"id": "frontchair", "label": "Стул передний", "src": "chair.webp", "x": 141, "y": 1088, "w": 93, "flip": false},
  {"id": "crate", "label": "Ящик для снеди", "src": "crate.webp", "x": 667, "y": 1227, "w": 94, "flip": true},
  {"id": "stones", "label": "Камни-валуны", "src": "stones.webp", "x": 64, "y": 1286, "w": 640, "flip": false}
];
