// Smoke-поднабор для итераций: ~30 интеграционных тестов, которые ловят
// облом в горячих зонах за секунды, а не за минуты.
//
// Каждый интеграционный тест поднимает настоящую собранную страницу в JSDOM
// (~0.9 с), поэтому в поднабор попадают только тесты дешевле ~4 с: медиана
// полного набора — 2.1 с, а самые дорогие (i18n #67, rollback #130) стоят
// 8–30 с и в smoke не входят. Полный набор всё равно гоняется перед PR.
//
// Правила подбора:
// - сборка и целостность артефакта — stale HTML ловится первым же тестом;
// - по одному-два теста на каждую горячую подсистему (облик и следы, Адвент и
//   ёлка, сохранения и облако, Telegram, бой и цепочка, i18n, мобильные
//   профили, релизные заметки);
// - тесты, которые уже раз ловили регрессии от наших правок (нумерация
//   релизов, архив косметики, следы после ивента).
export const SMOKE_INTEGRATION_TESTS = [
  // Сборка и загрузка
  'magitech build: standalone contains modular ES bundle',
  'Garage Wardrobe is a standalone visible tool',
  'magitech onboarding #51',
  'garage top bar actions',
  'dev tools (debug gate)',
  // Облик, следы, ёлка, Адвент
  'magitech release #98: live finger trail toggle sync',
  'magitech long chain: combat cosmetics follow UTC',
  'magitech wardrobe hides unowned rewards, honoring normalized unlock lists',
  'magitech Advent frame & weekly beer frame actually paint',
  'magitech advent claim: pauses garage snow while open',
  'seasonal Advent rules: a player chooses once, archives without loss',
  'annual Advent: a year-exclusive finale badge is separate',
  'magitech #100: «Можно и убрать ёлочку» retires the tree',
  // Сохранения, облако, профили
  'built raid saves: damaged storage is reported',
  'built raid saves: quota errors are visible',
  'built raid run save: event ornament cells',
  'magitech open beta #65: cloud profile sync',
  'magitech cloud merge keeps per-surface frame picks',
  'built raid Telegram is opt-in',
  // Бой
  'magitech clean classic combat',
  'magitech orbs: the real chain drops the SAME',
  'magitech chain wave: 1 actual disappearances',
  'magitech modes: Classic, Sprint',
  'magitech gear progression',
  'magitech defeat exit: live gold reward is not a finished run',
  // Настройки, язык, мобильные профили
  'magitech gameplay settings: three existing toggles',
  'magitech localization #58',
  'magitech haptics: combat feedback is immediate',
  'magitech mobile motion: separate FX spikes',
  'magitech mobile recovery: repeated failures cap their retry delay',
  // Релизные заметки: список выпусков и текущий номер уже дважды ломали CI
  'magitech update notice: first entry explains this release/history',
  'magitech update notice: a withdrawn release stays absent and the next release is still shown',
];

export const SMOKE_PATTERN = SMOKE_INTEGRATION_TESTS
  .map(name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  .join('|');
