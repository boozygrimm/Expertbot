// miniapp_preview/src/config_data.js
// Modular ES source for RAID: Магия стали (bundled via esbuild).
import { profileStorage } from './profile_visuals.js';
import { formatItemName, localizedItemName, localizedSlotName, tx } from './i18n.js';
import { ACHIEVEMENTS, HISTORY_OPEN, LEGACY_RUN_REGION, NEW_RUN_REQUEST, S, chance, el, elementRandom, formatRunProgressShort, normalizeRunMode, qs, qsa, randInt, random, savedRunInfo, syncClassAchievements } from './state_storage.js';
import { scheduleCloudProfileSync } from './cloud_api.js';
import { baseDamage, makeSkull } from './board_combat.js';
import { bonusPct, fmt, heal, isSkillUnlocked, perShield, repair, skillDuration } from './skills_flow.js';
import { PREPARED_MECH_ID, classEditor, pickerAffinities, pickerOpen, requestNewGame, set_PREPARED_MECH_ID } from './modals_garage.js';
import { UPDATES_OPEN } from './init_onboarding.js';
import { setStoryEvent, updateRegionLoreUi, updateSimulatorNoteUi } from './story_lore.js';
// ============================================================
// КЛАССИЧЕСКИЕ ПАРАМЕТРЫ: Dungeon Raid, сложность «Нормaл»
//
// Правила и числа сверяем со спецификацией Android 1.2.11, код/ассеты свои.
// Недоказанные границы и оставшиеся расхождения — в LUNAPARK.md §7.
// ============================================================
export const COLS = 6, ROWS = 6, CELL_COUNT = COLS * ROWS;
export const START_SKULLS = [3, 4];
// Original start: base max health 40 (InitNewGame) + accessory 10 = 50;
// armour = helmet 1 + armour 2 + shield 1 = 4; weapon damage 2.
export const START_HP = 50, START_MAX_ARMOR = 4;

// --- формулы урона (классика) ---
// Урон цепочки со мечом: (база + сила + рост «Урона» + наследник меха)
//                         + оружие × (число мечей в цепочке).
// Оборона всегда поглощает этот удар; пробитие — шанс снять каждый пункт
// поглощённой брони ПОСЛЕ расчёта потери HP (AttackSkull @0x2f630).
// (не путать с бронёй героя, где работает «долговечность»)
export const BASE_DAMAGE = 2;           // база 2 + стартовая сила 1 = 3 без мечей
export const HP_PER_SHIELD_ARMOR = 1;   // базовая броня за щит (+ точность + 2 × защита)
export const SHIELD_UPGRADE_POINTS = 2; // UP за токен щита, только при полной броне/Коррозии
export const HEAL_PER_POTION = 1;       // базовая лечение за зелье (+ удача)
export const GOLD_PER_COIN = 2;         // базовая золото за монетку (+ boost gold)
export const XP_PER_SKULL = 2;          // опыт за убитого черепа (+ boost XP)

// Bonus resource (классика): шанс каждого «лишнего» типа сверх первых трёх
// в цепочке; база 20% + 5% за соответствующий стат + 5% за харизматику
// + классные бонусы (Raider: 100% на 10+ клеток).
export const BONUS_BASE_CHANCE = 0.20;
// Confused flaw / Unexpected perk window (turnData.earlyTurns).
export const EARLY_TURNS = 5;
export const BASE_PIERCING = 0.50;      // вероятность пробития брони черепа (классика)
export const BASE_DURABILITY = 0.50;    // вероятность, что пункт брони героя не списывается
export const MAX_DURABILITY = 0.95;     // порог разрушения не ниже 5 из 101 исхода

export const SPAWN_EVERY_TURNS = 3;
export const BOSS_EVERY_TURNS = 10;
// Trophy interval carries across runs; the cap counts generated board tiles.
export const MAX_TROPHIES_PER_RUN = 3;
export const SPECIAL_EVERY_TURNS = 4;
export const UPGRADE_BAR_MAX = 100;    // полоса UP (от щитов) → выбор 1-из-4
export const GOLD_BOX_MAX = 100;       // золотой ящик → 1-из-3 предметов

// Черепа: формула оригинала (Classic, Normal) — docs/spec/01-board.md:
//   q = trunc(t · max(1, 1+(t−500)/700));  level = trunc(totalXP/100);
//   если level > 40: q = trunc(q · (1+(level−40)/60))
//   A = max(1, R(trunc(q/65), trunc(q/55)))   (⚔)
//   D = max(0, R(trunc(q/50), trunc(q/40)))   (🛡)
//   H = max(4, R(trunc(q/20), trunc(q/15)))   (❤️)
//   — без «первые 3 хода бесплатно» и без линейного роста.
// Босс: оригинал (specials.json multiplier «1»: ×3/×3/×6, spec 01-board.md)
export const BOSS_STATS = { atk: 3, def: 3, hp: 6 };

// Спец-черепы (не босс): оригинал (spec 01-board.md, GenerateStats @0x63098).
// 0.5 = усечение x/2 (Meat Shield A, Invisible H). Некоторые типы переопределяются по-особому — cf. makeSkull.
export const ENEMY_STAT_OVERRIDES = {
  2:  { atk: 2,   def: 1,  hp: 3 },    // Spiky
  3:  { atk: 0,   def: 6,  hp: 6 },    // Golden
  4:  { atk: 2,   def: 2,  hp: 4 },    // Healer
  5:  { atk: 2,   def: 10, hp: 0.5 },  // Invisible
  6:  { atk: 2,   def: 2,  hp: 4 },    // Acidic
  7:  { atk: 2,   def: 2,  hp: 4 },    // Flaming
  8:  { atk: 2,   def: 2,  hp: 4 },    // Freezing
  9:  { atk: 1,   def: 2,  hp: 4 },    // Poisonous
  10: { atk: 1,   def: 2,  hp: 6 },    // Kamikaze
  11: { atk: 2,   def: 2,  hp: 4 },    // Overseer
  12: { atk: 2,   def: 2,  hp: 4 },    // Corrosive
  13: { atk: 2,   def: 2,  hp: 4 },    // Thief
  14: { atk: 2,   def: 2,  hp: 4 },    // Chaotic
  15: { atk: 2,   def: 2,  hp: 4 },    // Mage
  16: { atk: 3,   def: 2,  hp: 3 },    // Assassin
  17: { atk: 2,   def: 1,  hp: 4 },    // Doppelganger (def = текущая броня героя)
  18: { atk: 2,   def: 2,  hp: 4 },    // Alchemist
  19: { atk: 4,   def: 1,  hp: 5 },    // Unstable
  20: { atk: 2,   def: 2,  hp: 4 },    // Vampire
  21: { atk: 2,   def: 2,  hp: 4 },    // Vengeful
  22: { atk: 2,   def: 2,  hp: 4 },    // Trampling
  23: { atk: 2,   def: 2,  hp: 4 },    // Greasy
  24: { atk: 2,   def: 2,  hp: 4 },    // Alpha
  25: { atk: 2,   def: 2,  hp: 4 },    // Magnetic
  26: { atk: 2,   def: 2,  hp: 4 },    // Brute
  27: { atk: 2,   def: 4,  hp: 3 },    // Armoured
  28: { atk: 2,   def: 2,  hp: 4 },    // Devourer
  29: { atk: 2,   def: 2,  hp: 4 },    // Defiler
  30: { atk: 0.5, def: 1,  hp: 5 },    // Meat Shield
  31: { atk: 2,   def: 2,  hp: 4 },    // Fleeing
  32: { atk: 2,   def: 2,  hp: 4 },    // Lich
};
export const SPECIAL_ABILITY_TYPES = [2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32];
// Счётчик 5→0 у Golden/Kamikaze/Unstable/Devourer (spec 01-board.md, «countdown=5»)
export const COUNTDOWN_TYPES = new Set([3, 10, 19, 28]);

// Русские названия и особенности (3 линии) для особых врагов.
export const ENEMY_FEATS = {
  2:  { name: 'Колючка',      feats: ['Попадёт в твою цепочку — вернёт весь её урон прямо тебе в лицо (один раз за цепочку, даже если погибает)', 'Шипы проходят мимо брони прямо в HP — добивай слабой цепочкой или навыком', 'Статы: ×2 ⚔ / броня / ×3 ❤️'] },
  3:  { name: 'Золотой',      feats: ['Ходячий кошелёк: успеешь прихлопнуть до конца таймера — высыплет 15–25 монет', 'Не успеешь — обидится и уйдёт с кассой, не оставив ни медяка', 'Статы: 0 ⚔ / ×6 🛡 / ×6 ❤️ · таймер 5'] },
  4:  { name: 'Знахарь',      feats: ['Каждый ход отпаивает до 2 раненых врагов до полного HP', 'Если все и так здоровы — раздаёт до 2 врагам +1 к атаке «для бодрости»', 'Статы: ×2 ⚔ / ×2 🛡 / ×4 ❤️'] },
  5:  { name: 'Невидимый',    feats: ['Половина обычного HP, зато броня ×10 — попробуй попади в того, кого не видно', 'Особых фокусов нет, но любит прятаться за чужими спинами и пугать Бронника', 'Статы: ×2 ⚔ / ×10 🛡 / ½ ❤️'] },
  6:  { name: 'Кислотный',    feats: ['Каждый ход портит одно обычное зелье, превращая его в едкую кислоту', 'Кислотное зелье не лечит, а жжёт тебя — на вкус, говорят, как лимон с гвоздями', 'Статы: ×2 ⚔ / ×2 🛡 / ×4 ❤️'] },
  7:  { name: 'Огненный',     feats: ['Каждый ход поджигает до 8 занятых соседей — и врагов, и твои ресурсы (кроме других Огненных)', 'Включишь горящую от Огненного клетку в свою цепочку — обожжёшься на величину его атаки прямо в HP (мимо брони). А вот твой «Огненный шар» для тебя безопасен', 'В конце хода горящие враги тоже получают ожог (но сперва успевают ударить). Потуши его первым. Статы: ×2 ⚔ / ×2 🛡 / ×4 ❤️'] },
  8:  { name: 'Стужа',        feats: ['Каждый ход замораживает до 2 клеток — ледяное спокойствие, которое всем мешает', 'Замороженные ресурсы не соединяются; ледяных врагов бить можно, зато сами они в спячке и не бьют', 'Статы: ×2 ⚔ / ×2 🛡 / ×4 ❤️'] },
  9:  { name: 'Отравленный',  feats: ['Если общий залп пробил твою броню, добавляет яд силой своей атаки', 'Пока Отравленный на поле, зелья не снимают яд у пилота «Биохимик» — профи в ядах спорят друг с другом', 'Статы: ⚔ / ×2 🛡 / ×4 ❤️'] },
  10: { name: 'Подрывник',    feats: ['Таймер 5 → 0: громкий «бабах» на половину твоего текущего HP', 'Убьёшь раньше — всё равно рванёт, но на прощание заденет только соседние клетки без врагов', 'Статы: ⚔ / ×2 🛡 / ×6 ❤️ · таймер 5'] },
  11: { name: 'Наблюдатель',  feats: ['Каждый ход вербует один твой меч, превращая его в обычного врага', 'Свежеиспечённого перебежчика можно сразу же пустить под нож следующей цепочкой', 'Статы: ×2 ⚔ / ×2 🛡 / ×4 ❤️'] },
  12: { name: 'Едкий',        feats: ['Пока этот товарищ на поле, твоя броня наотрез отказывается чиниться', 'Если выбран пилот «Штурмовик», Едкий одним своим появлением сжигает его броню до нуля', 'Статы: ×2 ⚔ / ×2 🛡 / ×4 ❤️'] },
  13: { name: 'Вор',          feats: ['Каждый ход утаскивает до 2 монет прямо с поля — и ни спасибо, ни сдачи', 'Монет нет — залезет в карман на 2 золота; а пилоту «Снабженец» ещё и по HP врежет за наглость', 'Статы: ×2 ⚔ / ×2 🛡 / ×4 ❤️'] },
  14: { name: 'Хаотический',  feats: ['Непоседа: каждый ход меняется местами со случайной клеткой', 'Если на новом месте стоял обычный враг — неловко вышло, он просто исчезает', 'Статы: ×2 ⚔ / ×2 🛡 / ×4 ❤️'] },
  15: { name: 'Антимаг',      feats: ['Пока Антимаг на поле, перезарядка всех твоих навыков ставится на паузу', 'Кнопки не тикают, пока ты не объяснишь ему, кто тут главный техник', 'Статы: ×2 ⚔ / ×2 🛡 / ×4 ❤️'] },
  16: { name: 'Ассасин',      feats: ['Добирается до нижнего ряда — и наносит 2× ⚔ коварного дополнительного урона', 'Плюс его обычная атака — итого 3× ⚔ в спину, лучше встречать его повыше', 'Статы: ×3 ⚔ / ×2 🛡 / ×3 ❤️'] },
  17: { name: 'Зеркальник',   feats: ['Каждый ход нагло копирует твою текущую броню в свою защиту', 'Любитель примерить чужой доспех: проще всего ломать его, когда у тебя самого 0 брони', 'Статы: ×2 ⚔ / 🛡 = твоя броня / ×4 ❤️'] },
  18: { name: 'Алхимик',      feats: ['Каждый ход перетасовывает до 2 случайных клеток — сплошные опыты без техники безопасности', 'Иногда так старается, что превращает клетку ровно в то же самое', 'Статы: ×2 ⚔ / ×2 🛡 / ×4 ❤️'] },
  19: { name: 'Нестабильный', feats: ['Таймер 5 → 0: щёлкает пальцами и телепортирует тебя на совершенно новое поле', 'Плюс: в новой комнате нет врагов. Минус: все твои заготовленные монеты и зелья тоже улетели', 'Статы: ×4 ⚔ / броня / ×5 ❤️ · таймер 5'] },
  20: { name: 'Вампир',       feats: ['Как только общий залп ранит тебя, Вампир лечится на величину своей атаки', 'Обычно не выше своего максимума HP, но против пилота «Перехватчик» способен разъесться сверх меры', 'Статы: ×2 ⚔ / ×2 🛡 / ×4 ❤️'] },
  21: { name: 'Мстительный',  feats: ['Запоминает каждую обиду: +1 к атаке за каждого врага, убитого твоей цепочкой', 'Даже только что выпавший Мстительный уже приходит на поле обиженным за коллег', 'Статы: ×2 ⚔ / ×2 🛡 / ×4 ❤️'] },
  22: { name: 'Хруст',        feats: ['Каждый ход наступает на случайный меч или щит — только хруст стоит', 'Сломанная клетка всё ещё мешается на поле, но не даёт ни урона, ни брони', 'Статы: ×2 ⚔ / ×2 🛡 / ×4 ❤️'] },
  23: { name: 'Скользкий',    feats: ['В каждом столбце проглатывает клетку прямо под первым подходящим врагом', 'Никакой награды за съеденную плитку — только тихое чавканье', 'Статы: ×2 ⚔ / ×2 🛡 / ×4 ❤️'] },
  24: { name: 'Альфа',        feats: ['Каждый ход тасует строй: меняет местами обычного врага с краю и пустую от врагов соседку', 'Строит из себя старшего по смене, но командует только рядовыми врагами', 'Статы: ×2 ⚔ / ×2 🛡 / ×4 ❤️'] },
  25: { name: 'Магнитный',    feats: ['Каждый ход притягивает и меняет местами крайние мечи или щиты с соседними клетками', 'По пути способен перетащить даже особого врага — техника безопасности тут бессильна', 'Статы: ×2 ⚔ / ×2 🛡 / ×4 ❤️'] },
  26: { name: 'Брутал',       feats: ['Каждый ход хватает соседнего обычного врага и швыряет прямо в тебя', 'Урон равен HP бедолаги-снаряда — чем толще сосед, тем больнее прилетит', 'Статы: ×2 ⚔ / ×2 🛡 / ×4 ❤️'] },
  27: { name: 'Панцирник',    feats: ['Глухая броня ×4: получает урон цепочки, только если следующий узел цепи ведёт строго вверх', 'Если залез в верхний ряд — неуязвим для мечей, жди пока спустится или двигай поле', 'Статы: ×2 ⚔ / ×4 🛡 / ×3 ❤️'] },
  28: { name: 'Пожиратель',   feats: ['Таймер 5 → 0: откусывает один шаг улучшения прямо с твоего снаряжения', 'Облизнётся, сбросит таймер обратно на 5 и снова начнёт присматриваться к доспехам', 'Статы: ×2 ⚔ / ×2 🛡 / ×4 ❤️ · таймер 5'] },
  29: { name: 'Бронелом',     feats: ['Пока Бронелом на поле, каждый поглощённый пункт урона гарантированно ломает твою броню', 'Стойкость брони уходит в отпуск — броски на сохранность просто пропускаются', 'Статы: ×2 ⚔ / ×2 🛡 / ×4 ❤️'] },
  30: { name: 'Бурдюк',       feats: ['Геройски (или случайно) перехватывает весь урон цепочки, который летел в других врагов', 'Атакует вполсилы, зато HP ×5 — пока не пробьёшь этого толстяка, остальные смеются за его спиной', 'Статы: ½ ⚔ / броня / ×5 ❤️'] },
  31: { name: 'Бегун',        feats: ['Каждый ход драпает на одну клетку вверх — явно знает, чем тут всё пахнет', 'Добежит до верхнего края — смоется с поля без награды и трофея', 'Статы: ×2 ⚔ / ×2 🛡 / ×4 ❤️'] },
  32: { name: 'Лич',          feats: ['Убьёшь Лича цепочкой мечей — он не умрёт, а спрячет душу в золотой филактерий', 'В следующем ходу собери цепочку из 3+ монет, обязательно захватив филактерий', 'Не успеешь до конца хода — Лич воскреснет как новенький. Соберёшь — победа и награда особого! Статы: ×2 ⚔ / ×2 🛡 / ×4 ❤️'] },
};

export const SKILLS = [
  // 42 native skills. 0..30 are ordinary, 31..39 unlock globally at class
  // level 10. Hidden 40/41 never unlock (debug/imported states only).
  { id: 'steal', name: 'Воровство', icon: '🦊', cooldown: 13, native: 0, desc: 'Враги бьют тебя в этом ходу, а у них из карманов сыплется золото' },
  { id: 'freeze', name: 'Мороз', icon: '❄', cooldown: 16, native: 1, desc: 'Превращает всех врагов в сосульки: этот ход они точно пропустят' },
  { id: 'heal', name: 'Благословение', icon: '❤', cooldown: 15, native: 2, desc: 'Разом выпивает все обычные зелья на поле — за здоровье!' },
  { id: 'repair', name: 'Ремонт', icon: '⚒', cooldown: 16, native: 3, desc: 'Собирает все щиты на поле: скотч, заклёпки и броня как новая' },
  { id: 'counter', name: 'Контратака', icon: '↩', cooldown: 18, native: 4, desc: 'Вместо атаки по тебе враги дружно лупят сами себя' },
  { id: 'shatter', name: 'Раскол', icon: '💥', cooldown: 18, native: 5, desc: 'У всех обычных врагов броня падает до 0, а атака — не выше 1' },
  { id: 'goldtouch', name: 'Золотое касание', icon: '🪙', cooldown: 15, native: 6, desc: 'Все мечи на поле превращаются в монеты — Мидас одобряет' },
  { id: 'teleport', name: 'Телепорт', icon: '✦', cooldown: 20, native: 7, desc: 'Тактическое бегство в новую комнату: свежее поле и ни одного врага' },
  { id: 'explosive', name: 'Взрывное зелье', icon: '🧨', cooldown: 18, native: 8, desc: 'Все зелья на поле становятся взрывными — осторожно, не трясти!' },
  { id: 'elixir', name: 'Эликсир', icon: '⚗', cooldown: 18, native: 9, desc: 'Все зелья на поле превращаются в опыт вместо лечения' },
  { id: 'enchant', name: 'Апгрейд', icon: '🛠', cooldown: 35, native: 10, desc: 'Бесплатное улучшение снаряжения (выбор 1 из 4) без похода в лавку' },
  { id: 'slash', name: 'Рассечение', icon: '🗡', cooldown: 12, native: 11, desc: 'Срезает случайную строку; в паре с «Хлобысь!» сметает всю доску' },
  { id: 'treasure', name: 'Это всё моё!', icon: '💎', cooldown: 18, native: 12, desc: 'Загребает все монеты с поля в один заход — без стыда и совести' },
  { id: 'scavenge', name: 'Черепаха!', icon: '🛡', cooldown: 15, native: 13, desc: 'Все мечи на поле срочно превращаются в щиты — уходим в глухую оборону' },
  { id: 'disarm', name: 'Сдать оружие!', icon: '⚔', cooldown: 25, native: 14, desc: 'Все обычные враги послушно бросают мечи и исчезают с поля' },
  { id: 'dazzle', name: 'Военный налог', icon: '✦', cooldown: 15, native: 15, desc: 'Все монеты на поле перековываются в мечи — казна идёт на фронт' },
  { id: 'boostdmg', name: 'Усиление урона', icon: '⚔', cooldown: 14, native: 16, desc: 'Урон оружия ×2 на этот ход — время рубить с плеча' },
  { id: 'boostgold', name: 'Усиление золота', icon: '🪙', cooldown: 15, native: 17, desc: 'Всё собранное золото ×2 в этом ходу — двойная выручка' },
  { id: 'boosthealth', name: 'Усиление лечения', icon: '❤', cooldown: 15, native: 18, desc: 'Лечение от зелий ×2 в этом ходу — двойная порция витаминов' },
  { id: 'boostarmour', name: 'Усиление брони', icon: '🛡', cooldown: 15, native: 19, desc: 'Броня и очки улучшений от щитов ×2 в этом ходу' },
  { id: 'exorcise', name: 'Разжаловать!', icon: '✝', cooldown: 18, native: 20, desc: 'Срывает погоны со случайного особого врага: теперь он самый обычный' },
  { id: 'banish', name: 'Изгнать!', icon: '☄', cooldown: 20, native: 21, desc: 'Вышвыривает случайного особого врага с поля вон (правда, без награды)' },
  { id: 'trap', name: 'Ловушка', icon: '🕸', cooldown: 18, native: 22, desc: 'Все новые враги выходят на поле уже помятыми — всего с 1 HP' },
  { id: 'biggame', name: 'Крупная дичь', icon: '👹', cooldown: 15, native: 23, desc: 'Повышает случайного обычного врага до особого — для охотников за трофеями' },
  { id: 'chamber', name: 'Джекпот', icon: '🪙', cooldown: 25, native: 24, desc: 'Все новые клетки, падающие на поле, окажутся блестящими монетами' },
  { id: 'magicsword', name: 'Магический меч', icon: '✨', cooldown: 14, native: 25, desc: 'Случайный меч на поле светится и бьёт сразу за пятерых' },
  { id: 'earthquake', name: 'Землетрясение', icon: '🌋', cooldown: 12, native: 26, desc: 'Хорошенько встряхивает всё поле, перемешивая клетки в новый расклад' },
  { id: 'explosivearmour', name: 'Взрывная броня', icon: '🛡', cooldown: 16, native: 27, desc: 'Наносит всем врагам на поле урон, равный 2× твоей текущей брони' },
  { id: 'fireball', name: 'Огненный шар', icon: '🔥', cooldown: 14, native: 28, desc: 'Сметает случайный квадрат 3×3 — где упадёт, там и чисто' },
  { id: 'mana', name: 'Зелье маны', icon: '🔹', cooldown: 20, native: 29, desc: 'Все зелья на поле становятся зельями маны — прощай, долгое ожидание' },
  { id: 'hack', name: 'Хлобысь!', icon: '🪓', cooldown: 24, native: 30, desc: 'Превращает случайный столбец в мечи; в паре с «Рассечением» чистит всю доску' },
];

// 7 уровней-стата (классика: 2 навыка + 2 стата в уровне)
// --- уровень: два навыка + два стата, выбор 2 из 4 (классика) ---
// Эффекты выводятся как «старое >> новое», как в оригинале.
export const STATS = [
  {
    id: 'strength', name: 'Сила', icon: '💪', chip: '+СИЛ', color: '#ffd97a',
    desc: '+1 к базовому урону и +5% к шансу бонусного опыта — сила есть, и опыт подтянется',
    effects: () => [
      tx('Базовый урон: {from} >> {to}', 'statEffectBaseDmg', { from: fmt(baseDamage()), to: fmt(baseDamage() + 1) }),
      tx('Шанс бонуса опыта: {from}% >> {to}%', 'statEffectBonusXp', { from: bonusPct('xp'), to: bonusPct('xp', 5) }),
    ],
    apply: () => S.hero.stats.strength++
  },
  {
    id: 'dexterity', name: 'Точность', icon: '🎯', chip: '+ТОЧ', color: '#b8a8ff',
    desc: '+1 к броне за щит и +5% к шансу бонусного щита — ловишь удары как профи',
    effects: () => [
      tx('Броня за щит: {from} >> {to}', 'statEffectArmorShield', { from: fmt(perShield()), to: fmt(perShield() + 1) }),
      tx('Шанс бонуса щита: {from}% >> {to}%', 'statEffectBonusShield', { from: bonusPct('shield'), to: bonusPct('shield', 5) }),
    ],
    apply: () => S.hero.stats.dexterity++
  },
  {
    id: 'vitality', name: 'Живучесть', icon: '❤', chip: '+ЖИВ', color: '#ff9d9d',
    get desc() { return S.mode === 'pretzel' ? '+5% к шансу бонусных зелий (в «Кренделе» HP держится на 100)' : '+5 к макс. HP и +5% к шансу бонусных зелий — крепче нервы, толще шкура'; },
    effects: () => [
      tx('Макс. HP: {from} >> {to}', 'statEffectMaxHp', { from: fmt(S.hero.maxHp), to: fmt(S.hero.maxHp + (S.mode === 'pretzel' ? 0 : 5)) }),
      tx('Шанс бонуса зелья: {from}% >> {to}%', 'statEffectBonusPotion', { from: bonusPct('potion'), to: bonusPct('potion', 5) }),
    ],
    apply: () => { S.hero.stats.vitality++; if (S.mode !== 'pretzel') { S.hero.hp += 5; S.hero.maxHp += 5; } }
  },
  {
    id: 'luck', name: 'Удача', icon: '🍀', chip: '+УДА', color: '#ffd94a',
    desc: '+1 к лечению за зелье и +5% к шансу бонусных монет — звон в кармане и бодрость в теле',
    effects: () => [
      tx('Лечение за зелье: {from} >> {to}', 'statEffectHealPotion', { from: fmt(HEAL_PER_POTION + S.hero.stats.luck), to: fmt(HEAL_PER_POTION + S.hero.stats.luck + 1) }),
      tx('Шанс бонусной монеты: {from}% >> {to}%', 'statEffectBonusCoin', { from: bonusPct('coin'), to: bonusPct('coin', 5) }),
    ],
    apply: () => S.hero.stats.luck++
  },
  {
    // Native stat 7: +5 to every bonus-token chance at once.
    id: 'charisma', name: 'Все бонусы', icon: '💎', chip: '+БОН', color: '#8fd0ff',
    desc: '+5% к шансу всех бонусных клеток сразу — тебе тут явно рады',
    effects: () => [
      tx('Монеты/зелья/опыт/щиты: {from}% >> {to}%', 'statEffectAllBonus', { from: bonusPct('coin'), to: bonusPct('coin', 5) }),
    ],
    apply: () => S.hero.stats.charisma++
  },
  {
    // Native stat 6: hp(2 * statIncrements.vitality) = +2×живучесть макс. HP.
    id: 'health', name: 'Здоровье', icon: '🩹', chip: '+ЗДР', color: '#ffb0b0',
    desc: '+10 к макс. HP (двойная порция Живучести, без лишних разговоров)',
    effects: () => [tx('Макс. HP: {from} >> {to}', 'statEffectMaxHp', { from: fmt(S.hero.maxHp), to: fmt(S.hero.maxHp + 10) })],
    apply: () => {
      if (S.mode === 'pretzel') return;   // Pretzel: рост HP отключён
      S.hero.maxHp += 10; S.hero.hp += 10;
    }
  },
  {
    id: 'damage', name: 'Урон', icon: '⚔', chip: '+УРН', color: '#ff8a7a',
    desc: '+2 к базовому урону — бьёшь заметно весомее',
    effects: () => [
      tx('Базовый урон: {from} >> {to}', 'statEffectBaseDmg', { from: fmt(baseDamage()), to: fmt(baseDamage() + 2) }),
    ],
    apply: () => S.hero.stats.damage++
  },
  {
    // Native stat 5: base.repair += 2 × dexterity → +2 брони за щит.
    id: 'defense', name: 'Защита', icon: '🛡', chip: '+ЗАЩ', color: '#a8c8ff',
    desc: '+2 к броне за каждый щит — латы чинятся вдвое бодрее',
    effects: () => [
      tx('Броня за щит: {from} >> {to}', 'statEffectArmorShield', { from: fmt(perShield()), to: fmt(perShield() + 2) }),
    ],
    apply: () => S.hero.stats.defense++
  },
];
export const ITEM_STAT_SHORT = {
  weaponDamage: 'Урон', baseDamage: 'База', leech: 'Вамп.', weaponPoison: 'Яд',
  pierce: 'Пробит.', quicken: '−КД', xpPerSkull: 'Опыт', goldPerCoin: 'Золото',
  strength: 'Сила', luck: 'Удача', maxHp: 'HP', maxArmor: 'Броня',
  spikes: 'Шипы', upgradePerShield: 'Апгр.', durability: 'Стойк.', blunt: '−Атк.',
  armorPerShield: 'Защ.', regen: 'Реген', dexterity: 'Точн.', vitality: 'Живуч.',
};
export function renderCharacterSummary(panel) {
  const h = S.hero, st = h.stats;
  const race = clsRace();
  const pilot = RACE_INFO[race] || RACE_INFO.Human;
  const esc = str => String(str || '').replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  const perksText = runClassConfig().perks.filter(Boolean).map(id => CLASS_TRAITS.perks[id].name).join(', ') || tx('нет', 'none');
  const flawsText = runClassConfig().flaws.filter(Boolean).map(id => CLASS_TRAITS.flaws[id].name).join(', ') || tx('нет', 'none');
  const gear = S.equipment || [];

  const upYield = resourceYield(S.upgradePerShield);
  const goldYield = resourceYield(S.goldPerCoin);
  const xpYield = resourceYield(S.xpPerSkull);
  const piercePct = Math.round(S.pierce * 100);
  const durPct = Math.round(S.durability * 100);
  const leechPct = Math.round(S.leech * 100);
  const upMax = upYield >= 4;
  const goldMax = goldYield >= 4;
  const xpMax = xpYield >= 4;
  const pierceMax = piercePct >= 95;
  const durMax = durPct >= 90;
  const leechMax = leechPct >= 25;
  const capWord = tx('МАКС', 'capMax');
  const capBadge = `<span class="stats-cap-badge">${esc(capWord)}</span>`;

  const activeEffects = [];
  if (S.leech > 0) activeEffects.push({
    text: leechMax ? tx('🩸 Вампиризм {pct}% · МАКС', 'fxVampMax', { pct: leechPct }) : tx('🩸 Вампиризм {pct}%/25%', 'fxVamp', { pct: leechPct }),
    capped: leechMax,
  });
  if (S.weaponPoison > 0) activeEffects.push({ text: tx('☠ Яд +{val}', 'fxPoison', { val: fmt(S.weaponPoison) }), capped: false });
  if (S.blunt > 0) activeEffects.push({ text: tx('🚫 −{val} атк.', 'fxBlunt', { val: fmt(S.blunt) }), capped: false });
  if (S.quicken > 0) activeEffects.push({ text: tx('⏱ −{val} КД · МАКС', 'fxQuicken', { val: fmt(S.quicken) }), capped: true });
  if (S.spikes > 0) activeEffects.push({ text: tx('🗡 Шипы {val}', 'fxSpikes', { val: fmt(S.spikes) }), capped: false });

  const effectsHtml = activeEffects.length
    ? activeEffects.map(fx => `<span class="stats-fx-chip${fx.capped ? ' is-capped' : ''}">${esc(fx.text)}</span>`).join('')
    : `<span class="stats-fx-empty">${esc(tx('Пока нет', 'fxEmpty'))}</span>`;

  const gearHtml = gear.map(it => {
    const keys = ITEM_KEYS.filter(key => itemValue(it, key) > 0);
    const chips = keys.length
      ? keys.map(key => {
          const def = ITEM_STAT[key];
          const label = ITEM_STAT_SHORT[key] || def.name;
          return `<span class="gear-chip" title="${esc(def.desc)}">${def.icon} ${esc(label)} +${esc(itemNumber(key, itemValue(it, key)))}</span>`;
        }).join('')
      : `<span class="gear-chip is-empty">${esc(tx('без бонусов', 'noBonuses'))}</span>`;
    return `<article class="gear-card">`
      + `<div class="gear-icon">${raidItemIcon(it.slot, it)}</div>`
      + `<div class="gear-main">`
      + `<div class="gear-head"><span class="gear-slot">${esc(localizedSlotName(it.slot, it.slotName))}</span><b class="gear-name">${esc(localizedItemName(it))}</b></div>`
      + `<div class="gear-chips">${chips}</div>`
      + `</div></article>`;
  }).join('');

  panel.innerHTML =
    `<div class="stats-tabs" role="tablist" aria-label="${esc(tx('Разделы свойств', 'statsTabsAria'))}">`
    + `<button type="button" class="stats-tab" role="tab" data-stats-tab="params" aria-selected="true">${esc(tx('📊 Параметры', 'statsTabParams'))}</button>`
    + `<button type="button" class="stats-tab" role="tab" data-stats-tab="gear" aria-selected="false">${esc(tx('🛡 Снаряжение ({n})', 'statsTabGear', { n: gear.length }))}</button>`
    + `</div>`
    + `<div class="stats-pane" data-stats-pane="params">`
    + `<div class="stats-pilot-card">`
    + `<img class="stats-pilot-img" src="${pilotArtPath(race)}" alt="" draggable="false">`
    + `<div class="stats-pilot-info">`
    + `<div class="stats-pilot-row"><span class="stats-pilot-label">${esc(tx('Пилот', 'statsPilotLabel'))}</span><b>${esc(pilot.name)}</b></div>`
    + `<p class="stats-pilot-desc">${esc(pilot.desc)}</p>`
    + `<div class="stats-traits">`
    + `<span class="stats-trait-chip is-perk"><b>${esc(tx('Пассивы меха:', 'statsPerksLabel'))}</b> ${esc(perksText)}</span>`
    + `<span class="stats-trait-chip is-flaw"><b>${esc(tx('Изъяны меха:', 'statsFlawsLabel'))}</b> ${esc(flawsText)}</span>`
    + (runPilotAffinity() ? `<span class="stats-trait-chip"><b>${esc(tx('Склонность:', 'statsAffinityLabel'))}</b> ${esc(pilotAffinityDescription())}</span>` : '')
    + `</div></div></div>`
    + `<div class="stats-section-label">${esc(tx('Отдача 1 плитки', 'statsYieldHeading'))}</div>`
    + `<div class="stats-grid-2">`
    + `<div class="stats-tile${upMax ? ' is-capped' : ''}"><span>${esc(tx('🛡 Щит', 'statsShieldLabel'))}</span><b>${esc(tx('+{val} бр.', 'statsShieldVal', { val: fmt(perShield()) }))}</b><small>${esc(tx('полн. → {yield}/4 UP{max}', 'statsShieldSub', { yield: upYield.toFixed(2), max: upMax ? ` · ${capWord}` : '' }))}</small></div>`
    + `<div class="stats-tile"><span>${esc(tx('🧪 Зелье', 'statsPotionLabel'))}</span><b>${esc(tx('+{val} HP', 'statsPotionVal', { val: fmt(HEAL_PER_POTION + st.luck) }))}</b><small>${esc(tx('реген +{val}/ход', 'statsPotionSub', { val: fmt(S.regen) }))}</small></div>`
    + `<div class="stats-tile${goldMax ? ' is-capped' : ''}"><span>${esc(tx('🪙 Монета', 'statsCoinLabel'))}</span><div class="stats-val-row"><b>+${goldYield.toFixed(2)}</b>${goldMax ? capBadge : ''}</div><small>${esc(goldMax ? tx('лимит золота достигнут', 'statsCoinSubMax') : tx('из 4.00 · золото в казну', 'statsCoinSub'))}</small></div>`
    + `<div class="stats-tile${xpMax ? ' is-capped' : ''}"><span>${esc(tx('⭐ Враг', 'statsEnemyLabel'))}</span><div class="stats-val-row"><b>+${xpYield.toFixed(2)}</b>${xpMax ? capBadge : ''}</div><small>${esc(xpMax ? tx('лимит опыта достигнут', 'statsEnemySubMax') : tx('из 4.00 · опыт за убийство', 'statsEnemySub'))}</small></div>`
    + `</div>`
    + `<div class="stats-section-label">${esc(tx('Защита и эффекты', 'statsDefenseHeading'))}</div>`
    + `<div class="stats-defense-row">`
    + `<div class="stats-mini${pierceMax ? ' is-capped' : ''}"><span>${esc(tx('🎯 Пробитие', 'statsPierceLabel'))}</span><div class="stats-val-row"><b>${piercePct}%</b>${pierceMax ? capBadge : ''}</div><small>${esc(pierceMax ? tx('лимит 95%', 'statsPierceMax') : tx('макс. 95%', 'statsPierceSub'))}</small></div>`
    + `<div class="stats-mini${durMax ? ' is-capped' : ''}"><span>${esc(tx('🧱 Стойкость', 'statsDurLabel'))}</span><div class="stats-val-row"><b>${durPct}%</b>${durMax ? capBadge : ''}</div><small>${esc(durMax ? tx('лимит апгр.', 'statsDurMax') : tx('макс. 90%', 'statsDurSub'))}</small></div>`
    + `<div class="stats-mini stats-mini-fx"><span>${esc(tx('✨ Эффекты', 'statsFxLabel'))}</span><div class="stats-fx-list">${effectsHtml}</div></div>`
    + `</div>`
    + `<div class="stats-core-bar" aria-label="${esc(tx('Базовые характеристики', 'statsCoreAria'))}">`
    + `<div class="stats-core-cell"><span>${esc(tx('Сила', 'statsCoreStr'))}</span><b>${fmt(st.strength)}</b><small>${esc(tx('ур. {val}', 'statsCoreDmgSub', { val: fmt(st.damage) }))}</small></div>`
    + `<div class="stats-core-cell"><span>${esc(tx('Точность', 'statsCoreDex'))}</span><b>${fmt(st.dexterity)}</b><small>${esc(tx('защ. {val}', 'statsCoreDefSub', { val: fmt(st.defense) }))}</small></div>`
    + `<div class="stats-core-cell"><span>${esc(tx('Живучесть', 'statsCoreVit'))}</span><b>${fmt(st.vitality)}</b><small>${esc(tx('HP/зел.', 'statsCoreVitSub'))}</small></div>`
    + `<div class="stats-core-cell"><span>${esc(tx('Удача', 'statsCoreLck'))}</span><b>${fmt(st.luck)}</b><small>${esc(tx('бон. {val}', 'statsCoreBonSub', { val: fmt(st.charisma) }))}</small></div>`
    + `</div>`
    + `</div>`
    + `<div class="stats-pane" data-stats-pane="gear" hidden>`
    + `<div class="gear-list">${gearHtml}</div>`
    + `</div>`;

  const tabs = [...panel.querySelectorAll('.stats-tab')];
  const panes = [...panel.querySelectorAll('.stats-pane')];
  const selectTab = name => {
    tabs.forEach(t => t.setAttribute('aria-selected', String(t.dataset.statsTab === name)));
    panes.forEach(p => { p.hidden = p.dataset.statsPane !== name; });
  };
  tabs.forEach(t => t.addEventListener('click', () => selectTab(t.dataset.statsTab)));
}

// Item modifiers use display units; native IDs below define ordering, not
// foreign item names/art. A quarter point is a point, never a percent.
export const ITEM_KEYS = ['weaponDamage', 'baseDamage', 'leech', 'weaponPoison', 'pierce', 'quicken',
  'xpPerSkull', 'goldPerCoin', 'strength', 'luck', 'maxHp', 'maxArmor', 'spikes',
  'upgradePerShield', 'durability', 'blunt', 'armorPerShield', 'regen', 'dexterity', 'vitality'];
export const ITEM_STAT = {
  weaponDamage: { name: 'Урон оружия', icon: '⚔', unit: 1, desc: 'Добавляет урон за каждый меч в цепочке — чем длиннее серия, тем громче хруст' },
  baseDamage: { name: 'Базовый урон', icon: '💥', unit: 1, desc: 'Добавляет постоянный урон к каждой твоей атаке — срабатывает даже на коротких цепях' },
  leech: { name: 'Вампиризм', icon: '🩸', unit: .01, percent: true, desc: 'После атаки подлечивает тебя на эту долю нанесённого урона (дробная часть отбрасывается — без мелочи; суммарно до 25%)' },
  weaponPoison: { name: 'Яд оружия', icon: '☠', unit: 1, desc: 'Удар мечом отравляет выжившего врага на 3 хода; повторно травить уже зелёного нельзя' },
  pierce: { name: 'Пробитие брони', icon: '🎯', unit: .01, percent: true, desc: 'За каждый пункт урона, увязший в броне врага, даёт шанс расколоть этот пункт брони (до 95%)' },
  quicken: { name: 'Ускорение КД', icon: '⏱', unit: 1, desc: 'Срезает перезарядку всех навыков на 1 ход — у нескольких таких вещей эффект не складывается' },
  xpPerSkull: { name: 'Опыт за врага', icon: '⭐', unit: .25, desc: 'Каждый собранный опыт приносит больше очков (база 2 + бонус от вещей до +2, итого макс. 4)' },
  goldPerCoin: { name: 'Золото за монету', icon: '🪙', unit: .25, desc: 'Каждая монета весомее звякает в кошельке (база 2 + бонус от вещей до +2, итого макс. 4)' },
  strength: { name: 'Сила', icon: '💪', unit: 1, desc: 'За каждую единицу: +1 к базовому урону и +5% к шансу бонусного опыта' },
  luck: { name: 'Удача', icon: '🍀', unit: 1, desc: 'За каждую единицу: +1 HP от каждого зелья и +5% к шансу бонусной монеты' },
  maxHp: { name: 'Макс. HP', icon: '❤', unit: 1, desc: 'Увеличивает максимальный запас здоровья (в испытании «Крендель» не действует — там строго 100)' },
  maxArmor: { name: 'Макс. броня', icon: '🛡', unit: 1, desc: 'Поднимает потолок брони — но новую толщину ещё придётся залатать щитами' },
  spikes: { name: 'Шипы', icon: '🗡', unit: 1, desc: 'Если перед атакой у тебя есть броня, возвращает колючий привет врагам, уже стоявшим на поле (их броня гасит часть урона)' },
  upgradePerShield: { name: 'Апгрейд за щит', icon: '⬆', unit: .25, desc: 'Когда броня уже полная, лишние щиты быстрее качают полоску апгрейда (база 2 + бонус от вещей до +2, итого макс. 4)' },
  durability: { name: 'Стойкость брони', icon: '🪨', unit: .01, percent: true, desc: 'Снижает шанс потерять броню за каждый поглощённый пункт урона (апгрейдом до 90%, новыми вещами до 95% — вечных лат не бывает)' },
  blunt: { name: 'Ослабление', icon: '🚫', unit: 1, desc: 'Если перед атакой врагов у тебя есть броня, после залпа сбивает атаку тех, кто уже стоял на поле. Снижение равно бонусу; ниже 1 атака не падает' },
  armorPerShield: { name: 'Броня за щит', icon: '🔰', unit: 1, desc: 'Каждый собранный щит чинит больше брони (но выше максимума не нальёт)' },
  regen: { name: 'Регенерация', icon: '♻', unit: 1, desc: 'Тихо подлечивает тебя в конце хода — успевает сработать прямо перед ядом' },
  dexterity: { name: 'Точность', icon: '🎯', unit: 1, desc: 'За каждую единицу: +1 к броне за щит и +5% к шансу бонусного щита' },
  vitality: { name: 'Живучесть', icon: '❤', unit: 1, get desc() { return S.mode === 'pretzel' ? '+5% к шансу бонусного зелья (в «Кренделе» максимум HP держится на 100)' : '+5 к максимуму здоровья и +5% к шансу бонусного зелья'; } },
};
export const ITEM_SLOTS = [
  { id: 'weapon', name: 'Оружие', icon: '⚔', main: 'weaponDamage', appearance: [0, 79], pool: [0, 1, 2, 3, 4, 6, 8, 9] },
  { id: 'helmet', name: 'Шлем', icon: '🪖', main: 'maxArmor', appearance: [80, 159], pool: [6, 7, 10, 11, 12, 13, 17] },
  { id: 'armour', name: 'Доспех', icon: '🥋', main: 'maxArmor', appearance: [240, 319], pool: [10, 11, 12, 14, 15, 17, 18, 19] },
  { id: 'shield', name: 'Щит', icon: '🛡', main: 'maxArmor', appearance: [160, 239], pool: [0, 1, 11, 12, 13, 15, 16] },
  { id: 'accessory', name: 'Аксессуар', icon: '💎', main: 'maxHp', appearance: [320, 399], pool: [5, 8, 9, 10, 17, 18, 19] },
].map(slot => ({ ...slot, pool: slot.pool.map(id => ITEM_KEYS[id]) }));
export const ITEM_NAMES = {
  weapon: ['Ржавый клинок', 'Кривая сабля', 'Тяжёлая булава', 'Колючий молот', 'Топор палача', 'Клинок стражи'],
  helmet: ['Мятый шлем', 'Кожаный капюшон', 'Рогатый венец', 'Шлем рыцаря', 'Каска рудокопа'],
  armour: ['Стёганый жилет', 'Кольчуга', 'Чешуйчатый панцирь', 'Кираса стража', 'Мантия мага'],
  shield: ['Щепка', 'Круглый щит', 'Башенный щит', 'Щит-башня', 'Рунический барьер'],
  accessory: ['Медное кольцо', 'Амулет удачи', 'Кулон охотника', 'Печать жреца', 'Талисман героя'],
};
export const ITEM_PREFIXES = ['Искра', 'Сумрак', 'Дозор', 'Грань', 'Эхо', 'Рассвет', 'Предел', 'Орбита', 'Зенит'];
// Only numeric appearance/name-pool sizes are used to preserve ITEM draws;
// the displayed names and graphics remain our own.
export const ITEM_NAME_POOLS = [[20, 15], [40, 12], [50, 13], [60, 12], [80, 15], [160, 17],
  [240, 16], [320, 17], [340, 14], [360, 11], [370, 14], [380, 16], [400, 16]];

export function itemSlotById(id) { return ITEM_SLOTS.find(slot => slot.id === id); }
export function itemValue(item, key) { return item?.mods?.[key] || 0; }
export function itemNumber(key, value) {
  return ITEM_STAT[key].percent ? Math.round(value * 100) + '%' : String(Number(value.toFixed(2)));
}
export function itemModText(key, value) {
  const def = ITEM_STAT[key];
  return def ? `${def.icon} ${def.name} +${itemNumber(key, Math.abs(value))}` : '';
}
export function itemModsText(item) {
  const keys = ITEM_KEYS.filter(key => itemValue(item, key) > 0);
  return keys.length ? keys.map(key => `${ITEM_STAT[key].name} +${itemNumber(key, itemValue(item, key))}`).join(' · ') : tx('без бонусов', 'noBonuses');
}
export function itemChanges(old, next) {
  return ITEM_KEYS.filter(key => itemValue(old, key) !== itemValue(next, key)).map(key => {
    const before = itemValue(old, key), after = itemValue(next, key);
    const delta = `${after > before ? '+' : '−'}${itemNumber(key, Math.abs(after - before))}`;
    return { key, before, after,
      text: `${ITEM_STAT[key].name}: ${itemNumber(key, before)} → ${itemNumber(key, after)} (${delta})` };
  });
}
export function resourceYield(total) { return 2 + Math.max(0, Math.min(2, total - 2)); }
export function initialEquipment() {
  return ITEM_SLOTS.map(slot => ({ slot: slot.id, slotName: slot.name, icon: slot.icon,
    appearance: slot.appearance[0], prefixAnchor: -1, displayPrefix: -1, suffixIndex: 0,
    name: tx('Стартовое: {slot}', 'starterItem', { slot: slot.name.toLowerCase() }),
    mods: slot.id === 'weapon' ? { weaponDamage: 2 } : slot.id === 'accessory'
      ? { maxHp: S.mode === 'pretzel' ? 0 : 10 }
      : { maxArmor: slot.id === 'armour' ? (hasFlaw('Slim') ? 1 : 2) : 1 } }));
}
export function equipmentTotals() {
  const totals = {};
  for (const key of ITEM_KEYS) {
    const unit = ITEM_STAT[key].unit;
    totals[key] = Number((S.equipment.reduce((sum, item) => sum + Math.round(itemValue(item, key) / unit), 0) * unit).toFixed(2));
  }
  totals.health = S.mode === 'pretzel' ? 0 : totals.maxHp + 5 * totals.vitality;
  return totals;
}
// Recompute once per operation. Never subtract an old item and clamp before
// adding its replacement: that loses overflow, armour deficit and HP.
export function updateEquipmentStats() {
  const next = equipmentTotals(), old = S.equipmentApplied || next, h = S.hero;
  const delta = key => Number((next[key] - old[key]).toFixed(2));
  h.weaponDamage = Math.max(0, h.weaponDamage + delta('weaponDamage'));
  h.maxArmor = Math.max(0, h.maxArmor + delta('maxArmor'));
  h.armor = Math.max(0, h.armor + delta('maxArmor'));
  const health = delta('health');
  h.maxHp = Math.max(1, h.maxHp + health);
  h.hp = health > 0 ? h.hp + health : Math.min(h.hp, h.maxHp);
  for (const key of ['strength', 'luck', 'dexterity', 'vitality']) h.stats[key] += delta(key);
  S.baseDamageBonus += delta('baseDamage');
  S.armorPerShield += delta('armorPerShield');
  for (const key of ['spikes', 'leech', 'weaponPoison', 'blunt', 'regen']) S[key] = Math.max(0, Number((S[key] + delta(key)).toFixed(2)));
  for (const key of ['xpPerSkull', 'goldPerCoin', 'upgradePerShield']) S[key] = 2 + next[key];
  S.pierce = Math.min(.95, Number(((hasFlaw('Cautious') ? .30 : .50) + next.pierce).toFixed(2)));
  S.durability = Math.min(MAX_DURABILITY, Number((BASE_DURABILITY + next.durability).toFixed(2)));
  const quicken = next.quicken > 0 ? 1 : 0;
  if (quicken !== S.quicken) {
    const shift = S.quicken - quicken;
    for (const id of S.skills) {
      S.skillDurations[id] = skillDuration(id) + shift;
      S.skillCooldowns[id] = Math.max(0, (S.skillCooldowns[id] || 0) + shift);
    }
    S.quicken = quicken;
  }
  S.equipmentApplied = next;
}
export function equipItem(item) {
  const index = S.equipment.findIndex(old => old.slot === item.slot);
  if (index < 0) return false;
  const gear = { ...item, mods: { ...item.mods } };
  delete gear.scroll; delete gear.scrollBlocked;
  S.equipment[index] = { ...S.equipment[index], ...gear };
  updateEquipmentStats();
  return true;
}
export function addItemModifier(item, key, amount) {
  const value = Math.max(0, Number((itemValue(item, key) + amount).toFixed(2)));
  if (value) item.mods[key] = value; else delete item.mods[key];
}
export function itemStep(key, downgrade = false) {
  if (key === 'leech') {
    const total = Math.round(S.leech * 100);
    return (total < (downgrade ? 18 : 15) ? 5 : total < (downgrade ? 23 : 21) ? 3 : 2) / 100;
  }
  if (key === 'durability') {
    const total = Math.round(S.durability * 100);
    return (total < (downgrade ? 75 : 70) ? 10 : total < (downgrade ? 83 : 80) ? 5 : total < (downgrade ? 88 : 86) ? 3 : 2) / 100;
  }
  if (key === 'maxHp') return S.mode === 'pretzel' ? 0 : 10;
  if (key === 'weaponPoison') return 2;
  if (key === 'pierce') return .10;
  if (key === 'regen') return hasPerk('Faithful') ? 2 : 1;
  return ITEM_STAT[key]?.unit === .25 ? .25 : 1;
}
export function itemUpgradeAllowed(key) {
  if (key === 'quicken') return S.quicken < 1;
  if (key === 'leech') return Math.round(S.leech * 100) < 25;
  if (key === 'pierce') return Math.round(S.pierce * 100) < 95;
  if (key === 'durability') return Math.round(S.durability * 100) < 90;
  if (key === 'maxHp') return S.mode !== 'pretzel';
  return !['goldPerCoin', 'xpPerSkull', 'upgradePerShield'].includes(key) || resourceYield(S[key]) < 4;
}
export function randomItemUpgrade(slotId, allowQuicken = true) {
  let pool = itemSlotById(slotId).pool.filter(key => allowQuicken || key !== 'quicken');
  // This draw exists outside Sprint even if the slot never offered weaken.
  const weakenAllowed = S.mode !== 'sprint' && randInt(0, S.blunt, 4) === 0;
  pool = pool.filter(key => (key !== 'blunt' || weakenAllowed) && itemUpgradeAllowed(key));
  return pool[randInt(0, pool.length - 1, 4)];
}
export function makeUpgradeOffer(slotId) {
  const item = S.equipment.find(entry => entry.slot === slotId);
  const key = randomItemUpgrade(slotId, !itemValue(item, 'quicken')), value = itemStep(key);
  return describeUpgradeOffer(slotId, key, value);
}
export function describeUpgradeOffer(slotId, key, value) {
  const slot = itemSlotById(slotId), item = S.equipment.find(entry => entry.slot === slotId);
  const before = itemValue(item, key);
  return { slot: slot.id, slotName: slot.name, icon: slot.icon, key, value, name: ITEM_STAT[key].name,
    label: itemModText(key, value), desc: ITEM_STAT[key].desc,
    comparison: `${itemNumber(key, before)} → ${itemNumber(key, before + value)}` };
}
export function applyUpgradeOffer(offer) {
  const item = S.equipment.find(entry => entry.slot === offer?.slot);
  // An upgrade only adds to this item. Trade-offs belong to shop generation;
  // reductions by Devourer use their separate path below.
  if (!item || !ITEM_KEYS.includes(offer.key) || !Number.isFinite(offer.value) || offer.value <= 0) return false;
  addItemModifier(item, offer.key, offer.value);
  updateEquipmentStats();
  return true;
}
export function reduceItemModifier(item, key) {
  const amount = Math.min(itemValue(item, key), itemStep(key, true));
  addItemModifier(item, key, -amount);
  updateEquipmentStats();
  return amount;
}
export function makeItem(slotId) {
  const slot = itemSlotById(slotId), old = S.equipment.find(item => item.slot === slotId);
  const appearance = randInt(...slot.appearance, 2), previous = old.prefixAnchor ?? -1;
  const displayPrefix = randInt(previous < 136 ? previous + 1 : previous, previous < 136 ? previous + 10 : 147, 2);
  const suffixCount = ITEM_NAME_POOLS.find(([end]) => appearance < end)[1];
  const suffixIndex = randInt(0, suffixCount - 1, 2);
  const names = ITEM_NAMES[slotId];
  const item = { slot: slotId, slotName: slot.name, icon: slot.icon, appearance,
    prefixAnchor: previous < 136 ? displayPrefix : previous, displayPrefix, suffixIndex,
    name: formatItemName(names[suffixIndex % names.length], ITEM_PREFIXES[Math.min(ITEM_PREFIXES.length - 1, Math.floor(displayPrefix / 18))]), mods: {} };
  const roll = probability => random(2) < Math.fround(probability);
  const doubleArmour = slotId === 'armour' && roll(.2);
  item.mods[slot.main] = itemValue(old, slot.main) + (slotId === 'accessory' ? itemStep('maxHp') / 2 : doubleArmour ? 2 : 1);
  let helmetUpgraded = false;
  for (const key of ITEM_KEYS.filter(key => key !== slot.main && itemValue(old, key) > 0)) {
    const value = itemValue(old, key);
    const transfer = () => { item.mods[key] = Math.max(0, Number((value - itemStep(key, true)).toFixed(2))); };
    if (slotId === 'weapon' && roll(.15)) {
      transfer(); addItemModifier(item, 'weaponDamage', 1);
    } else if (slotId === 'helmet' && roll(.2)) {
      if (itemUpgradeAllowed(key) && !helmetUpgraded && roll(.5)) {
        item.mods[key] = Number((value + itemStep(key)).toFixed(2)); helmetUpgraded = true;
      } else { transfer(); addItemModifier(item, 'maxArmor', 1); }
    } else if (slotId === 'armour' && !doubleArmour && roll(.1)) {
      transfer(); addItemModifier(item, 'maxArmor', 1);
    } else if (slotId === 'shield' && roll(key === 'weaponDamage' ? .7 : .2)) {
      transfer(); addItemModifier(item, key !== 'weaponDamage' && roll(.2) ? 'weaponDamage' : 'maxArmor', 1);
    } else if (slotId === 'accessory' && roll(.1)) {
      transfer(); const chosen = randomItemUpgrade(slotId, false); addItemModifier(item, chosen, itemStep(chosen));
    } else item.mods[key] = value;
  }
  if (slotId === 'accessory' && (S.mode === 'pretzel' || roll(.5))) {
    const chosen = randomItemUpgrade(slotId, !itemValue(item, 'quicken')); addItemModifier(item, chosen, itemStep(chosen));
  }
  for (const key of ITEM_KEYS) if (!itemValue(item, key)) delete item.mods[key];
  return item;
}
export function drawItemSlots(count, stream, create) {
  const slots = ITEM_SLOTS.map(slot => slot.id), offers = [];
  for (let n = 0; n < count; n++) {
    const [slot] = slots.splice(randInt(0, slots.length - 1, stream), 1);
    offers.push(create(slot));
  }
  return offers;
}

// ============================================================
// КЛАССЫ И РАСЫ (классика: 10 мехов, каждый — Perk/Flaw/Race/Уникальный навык)
// String IDs are our stable profile keys. Numeric native IDs order random
// trophy unlocks independently of the presentation order in this picker.
// ============================================================
export const CLASSES = [
  { id: 'adventurer', native: 0, name: 'Авантюрист', icon: '❔', race: 'Human', uniqueSkill: 'teleport', pool: ['steal', 'freeze', 'heal', 'repair', 'counter', 'shatter', 'goldtouch', 'teleport', 'explosive', 'elixir', 'enchant', 'slash', 'treasure', 'scavenge', 'disarm', 'dazzle', 'boostdmg', 'boostgold', 'boosthealth', 'boostarmour'],
    perk: '—', flaw: '—', raceName: 'Наёмник',
    perkDesc: 'нет пассивов', flawDesc: 'нет изъянов',
    clsDesc: 'Стартовый мех без пассива и изъяна; получает все открытые навыки',
    uniqueSkillDesc: 'Нет фиксированного: случайный выбор из всех открытых навыков' },
  { id: 'barbarian', native: 4, name: 'Варвар', icon: '🪓', race: 'Orc', uniqueSkill: 'berserk', pool: ['berserk', 'repair', 'counter', 'shatter', 'teleport', 'elixir', 'enchant', 'slash', 'treasure', 'scavenge', 'disarm', 'boostdmg', 'boosthealth', 'boostarmour', 'banish', 'exorcise', 'trap', 'biggame', 'magicsword', 'explosivearmour'],
    perk: 'Strong', flaw: 'Reckless', perkName: 'Сила', flawName: 'Безрассудство', raceName: 'Штурмовик',
    perkDesc: '+1 базового урона', flawDesc: '-10% шанс бонусных щитов',
    clsDesc: 'пассив: Сила · изъян: Безрассудство · пилот: Штурмовик (оглушение 10%)',
    uniqueSkillDesc: 'Берсерк (14): убийство врага восстанавливает HP в размере его атаки' },
  { id: 'mage', native: 5, name: 'Маг', icon: '🔮', race: 'Changeling', uniqueSkill: 'rune', pool: ['rune', 'freeze', 'heal', 'repair', 'goldtouch', 'teleport', 'explosive', 'elixir', 'enchant', 'treasure', 'dazzle', 'boostgold', 'boosthealth', 'banish', 'exorcise', 'chamber', 'magicsword', 'earthquake', 'fireball', 'mana'],
    perk: 'Gifted', flaw: 'Frail', perkName: 'Одарённость', flawName: 'Хрупкость', raceName: 'Тактик',
    perkDesc: '5% зелий выпадают как mana-зелья (−1 к кулдауну навыка)', flawDesc: '-10 макс. HP',
    clsDesc: 'пассив: Одарённость · изъян: Хрупкость · пилот: Тактик («Хоть шерсти клок...»)',
    uniqueSkillDesc: 'Руна (12): замкнутая цепочка из 4+ узлов собирает интерьер, кроме особых и боссов' },
  { id: 'ranger', native: 1, name: 'Разведчик', icon: '🏹', race: 'Elf', uniqueSkill: 'volley', pool: ['volley', 'heal', 'repair', 'counter', 'shatter', 'teleport', 'explosive', 'elixir', 'enchant', 'treasure', 'scavenge', 'disarm', 'boostdmg', 'boosthealth', 'banish', 'trap', 'biggame', 'chamber', 'magicsword', 'mana'],
    perk: 'Agile', flaw: 'Slim', perkName: 'Ловкость', flawName: 'Тощий', raceName: 'Биохимик',
    perkDesc: '5% мечей выпадают стрелками (стрелять на 1 клетку)', flawDesc: '-1 броня',
    clsDesc: 'пассив: Ловкость · изъян: Тощий · пилот: Биохимик (медленный яд)',
    uniqueSkillDesc: 'Навесом! (15): все мечи → стрелы (летят через одну клетку прямо за шиворот)' },
  { id: 'rogue', native: 6, name: 'Вор', icon: '🗡', race: 'Sauren', uniqueSkill: 'greed', pool: ['greed', 'steal', 'heal', 'repair', 'counter', 'goldtouch', 'explosive', 'elixir', 'enchant', 'slash', 'treasure', 'scavenge', 'disarm', 'dazzle', 'boostgold', 'boosthealth', 'trap', 'biggame', 'chamber', 'magicsword'],
    perk: 'Frugal', flaw: 'Clumsy', perkName: 'Бережливость', flawName: 'Неловкость', raceName: 'Снабженец',
    perkDesc: '+10% шанс бонусных монет', flawDesc: '3% щитов выпадают сломанными (дают 0)',
    clsDesc: 'пассив: Бережливость · изъян: Неловкость · пилот: Снабженец (50% шанс розыгрыша свитка)',
    uniqueSkillDesc: 'Жадность (25): убивает всех врагов рядом с монетой' },
  { id: 'paladin', native: 7, name: 'Паладин', icon: '🛡', race: 'Dragonkin', uniqueSkill: 'laststand', pool: ['laststand', 'heal', 'repair', 'counter', 'shatter', 'explosive', 'elixir', 'slash', 'treasure', 'scavenge', 'disarm', 'boostdmg', 'boosthealth', 'boostarmour', 'banish', 'exorcise', 'biggame', 'chamber', 'magicsword', 'explosivearmour'],
    perk: 'Intimidating', flaw: 'Zealous', perkName: 'Устрашающий', flawName: 'Рьяный', raceName: 'Термит',
    perkDesc: 'особый враг вдвое реже заменяется смертным врагом пилота', flawDesc: 'монстры появляются на 1 ход раньше',
    clsDesc: 'пассив: Устрашающий · изъян: Рьяный · пилот: Термит (поджог при применении навыка)',
    uniqueSkillDesc: 'Последний рубеж (35): полное лечение HP, если герой погибнет в этот ход' },
  { id: 'priest', native: 3, name: 'Жрец', icon: '✨', race: 'Faun', uniqueSkill: 'wish', pool: ['wish', 'freeze', 'heal', 'shatter', 'goldtouch', 'teleport', 'explosive', 'elixir', 'enchant', 'treasure', 'scavenge', 'dazzle', 'boosthealth', 'boostarmour', 'banish', 'exorcise', 'magicsword', 'earthquake', 'fireball', 'mana'],
    perk: 'Faithful', flaw: 'Cautious', perkName: 'Праведный', flawName: 'Осторожный', raceName: 'Выживальщик',
    perkDesc: 'улучшение регенерации даёт +2 вместо +1', flawDesc: '-20% пробития брони',
    clsDesc: 'пассив: Праведный · изъян: Осторожный · пилот: Выживальщик (минимум HP при повышении уровня)',
    uniqueSkillDesc: 'Желание — одноразовый навык: собрать все клетки доски' },
  { id: 'raider', native: 2, name: 'Разбойник', icon: '🏴', race: 'Halfling', uniqueSkill: 'masochism', pool: ['masochism', 'heal', 'repair', 'counter', 'goldtouch', 'explosive', 'elixir', 'slash', 'treasure', 'dazzle', 'boostdmg', 'boostgold', 'boosthealth', 'boostarmour', 'exorcise', 'trap', 'biggame', 'chamber', 'magicsword', 'explosivearmour'],
    perk: 'Daring', flaw: 'Cocky', perkName: 'Дерзкий', flawName: 'Наглый', raceName: 'Бронник',
    perkDesc: '100% бонус с десятой клетки каждого типа', flawDesc: '3 узла: ресурсы убираются без награды; убийства дают опыт',
    clsDesc: 'пассив: Дерзкий · изъян: Наглый · пилот: Бронник (улучшение брони за серию убийств)',
    uniqueSkillDesc: 'Мазохизм (15): превращает все монетки во врагов' },
  { id: 'warrior', native: 8, name: 'Воин', icon: '⚔️', race: 'Dwarf', uniqueSkill: 'charge', pool: ['charge', 'heal', 'repair', 'counter', 'shatter', 'goldtouch', 'teleport', 'enchant', 'slash', 'treasure', 'scavenge', 'disarm', 'dazzle', 'boostdmg', 'boostarmour', 'banish', 'trap', 'biggame', 'magicsword', 'explosivearmour'],
    perk: 'Tough', flaw: 'Noisy', perkName: 'Прочный', flawName: 'Громкий', raceName: 'Проломщик',
    perkDesc: '+10 макс. HP', flawDesc: 'монстры получают +5% HP',
    clsDesc: 'пассив: Прочный · изъян: Громкий · пилот: Проломщик (вертикальный апперкот)',
    uniqueSkillDesc: 'Рывок (18): собирать все клетки по краю поля' },
  { id: 'assassin', native: 9, name: 'Ассасин', icon: '🗡', race: 'Werewolf', uniqueSkill: 'haste', pool: ['haste', 'steal', 'freeze', 'counter', 'shatter', 'teleport', 'explosive', 'elixir', 'treasure', 'disarm', 'dazzle', 'boostdmg', 'boosthealth', 'banish', 'trap', 'biggame', 'chamber', 'magicsword', 'explosivearmour', 'fireball'],
    perk: 'Cunning', flaw: 'Sneaky', perkName: 'Хитрый', flawName: 'Незаметный', raceName: 'Перехватчик',
    perkDesc: '-1 к перезарядке 4-го навыка', flawDesc: '+1 HP у обычных врагов',
    raceDesc: 'Калечение: в конце хода собирает обычных врагов с HP ниже их собственной защиты; даёт опыт, не действует на особых и боссов.',
    clsDesc: 'пассив: Хитрый · изъян: Незаметный · пилот: Перехватчик (автосбор ослабленных обычных врагов)',
    uniqueSkillDesc: 'Спешка (16): ставит на поле цепную клетку — она подходит к любому типу' },
];
// Mortal enemy per race (original GetMortalEnemyType table).
export const MORTAL_BY_RACE = {
  Human: 0, Elf: 9, Dwarf: 14, Sauren: 13, Faun: 16,
  Orc: 12, Halfling: 5, Werewolf: 20, Dragonkin: 8, Changeling: 19,
};
export const CLASS_BY_ID = Object.fromEntries(CLASSES.map(c => [c.id, c]));

// --- уникальные навыки мехов (заполнение — после парраметров/мехов) ---
// Телепорт/Затачивание/Мороз/... — в SKILLS; ниже — уникальные навыки мехов,
// которые предлагаются в меню уровня; глобальный unlock — на ур.10 меха.
export const UNIQUE_SKILLS = [
  { id: 'berserk', native: 34, name: 'Берсерк', icon: '🪓', cooldown: 14, desc: 'Каждый убитый враг возвращает тебе HP в размере своей атаки — злее бьёшь, здоровее будешь' },
  { id: 'rune', native: 35, name: 'Руна', icon: '🔮', cooldown: 12, desc: 'Замкни контур из 4+ узлов — соберёшь всё внутри без урона (только особые и Титаны гордо остаются)' },
  { id: 'greed', native: 36, name: 'Жадность', icon: '💀', cooldown: 25, desc: 'Мгновенно прихлопывает всех врагов, имевших неосторожность встать рядом с монетой' },
  { id: 'laststand', native: 37, name: 'Последний рубеж', icon: '🛡', cooldown: 35, desc: 'Если тебя всё-таки добьют в этот ход — тут же вскакиваешь с полным HP, как ни в чём не бывало' },
  { id: 'wish', native: 33, name: 'Желание', icon: '✨', cooldown: 0, desc: 'Одноразовый козырь на весь рейд: разом собирает абсолютно все клетки доски' },
  { id: 'masochism', native: 32, name: 'Мазохизм', icon: '🏴', cooldown: 15, desc: 'Все монеты превращаются во врагов — кто сказал, что лёгкий путь интересен?' },
  { id: 'charge', native: 38, name: 'Рывок', icon: '⚔️', cooldown: 18, desc: 'Проносится вихрем по всему периметру, сметая все клетки по краям поля' },
  { id: 'haste', native: 39, name: 'Спешка', icon: '🗡', cooldown: 16, desc: 'Ставит на поле универсальную цепную клетку — стыкуется вообще с чем угодно' },
  { id: 'volley', native: 31, name: 'Навесом!', icon: '🏹', cooldown: 15, desc: 'Все мечи становятся стрелами и летят через одну клетку — прямо за спину врагам' },
  { id: 'shock', name: 'Шок', icon: '⚡', cooldown: 14, native: 40, nativeOnly: true, desc: 'Собирает щиты и монеты в верхней половине; в паре с «Благоговением» идёт цепью' },
  { id: 'awe', name: 'Благоговение', icon: '🌀', cooldown: 14, native: 41, nativeOnly: true, desc: 'Собирает щиты и зелья в нижней половине; в паре с «Шоком» идёт цепью' },
];
export const ALL_SKILLS = SKILLS.concat(UNIQUE_SKILLS);
// Keep the 42-ID native/I1 domain intact. This approved RAID-only module
// is available in NEW v3 runs, never as a native shop scroll.
export const RETUNE_SKILL = { id: 'retune', name: 'Перенастройка', icon: '◇', native: 42,
  cooldown: 12, desc: 'Перекрась стихию у 1–3 целых незамороженных мечей или стрел. С отдельным подтверждением и без траты хода!' };
export const SKILL_BY_ID = Object.fromEntries([...ALL_SKILLS, RETUNE_SKILL].map(s => [s.id, s]));

// --- мех выбранный пользователем (пикер в начале забега) ---
export function loadStoredClassId() {
  try {
    const raw = profileStorage.getItem('raid:class');
    return (raw && classDefinition(raw)) ? raw : 'adventurer';
  } catch (e) { return 'adventurer'; }
}
// --- уровни мехов (персистентные, localStorage) ---
export const CLASS_LEVELS_KEY = 'raid:classLevels';
export let classLevels = { adventurer: 1 };
export function loadClassLevels() {
  try {
    const raw = profileStorage.getItem(CLASS_LEVELS_KEY);
    let obj = raw ? JSON.parse(raw) : {};
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) obj = {};
    // localStorage — внешние данные: чистим значения, иначе строка из него
    // попадёт в innerHTML карточки меха (и в арифметику levelUpClass).
    const clean = {};
    for (const id of Object.keys(obj)) {
      if (!classDefinition(id)) continue;
      const lvl = Number(obj[id]);
      if (Number.isFinite(lvl) && lvl >= 1) clean[id] = Math.min(10, Math.floor(lvl));
    }
    clean.adventurer = Math.max(1, clean.adventurer || 1);
    return clean;
  } catch (e) { return { adventurer: 1 }; }
}
export function saveClassLevels() {
  try { profileStorage.setItem(CLASS_LEVELS_KEY, JSON.stringify(classLevels)); } catch (e) {}
  scheduleCloudProfileSync();
}
export function classLevelOf(id) { return (classLevels && classLevels[id]) || 0; }
export function isClassUnlocked(id) { return classLevelOf(id) >= 1; }
export function unlockClass(id) {
  if (!classDefinition(id)) return;
  classLevels[id] = Math.max(1, classLevelOf(id));
  saveClassLevels();
  syncClassAchievements();
}
export function levelUpClass(id) {
  if (!classDefinition(id)) return;
  if (!isClassUnlocked(id)) classLevels[id] = 1;
  else classLevels[id] = Math.min(10, (classLevelOf(id) || 1) + 1);   // original cap: level 10
  saveClassLevels();
  syncClassAchievements();
}

export let selectedClassId = 'adventurer';
export function getSelectedClassId() {
  return isClassUnlocked(selectedClassId) ? selectedClassId : 'adventurer';
}
export function setSelectedClassId(id) {
  if (!classDefinition(id)) return;
  if (!isClassUnlocked(id)) return;
  selectedClassId = id;
  try { profileStorage.setItem('raid:class', id); } catch (e) {}
}
// --- persistent class setup; the live run owns a separate frozen snapshot ---
export const CLASS_CONFIG_KEY = 'raid:classConfigs';
export const CLASS_PAIR_LEVELS = [1, 3, 7, 9];
export const RACE_INFO = {
  Human: { name: 'Наёмник', desc: 'Базовый профиль без отдельного пассива пилота.' },
  Elf: { name: 'Биохимик', desc: 'Яд на враге ослабляет его атаку. Смертный враг пилота — Отравленный: пока он на поле, зелья не снимают яд героя.' },
  Dwarf: { name: 'Проломщик', desc: 'Удар снизу вверх по вертикальной цепочке усиливается. Смертный враг пилота — Хаотический: блокирует остальные прямые удары цепочкой.' },
  Sauren: { name: 'Снабженец', desc: 'Вдвое выше шанс розыгрыша свитка в магазине. Смертный враг пилота — Вор: кража золота также ранит героя.' },
  Faun: { name: 'Выживальщик', desc: 'При повышении уровня поднимает HP хотя бы до 25% максимума. Смертный враг пилота — Ассасин: в нижнем ряду наносит герою дополнительный урон.' },
  Orc: { name: 'Штурмовик', desc: '10% шанс оглушить пережившего прямой удар врага. Смертный враг пилота — Едкий: появление обнуляет броню героя.' },
  Halfling: { name: 'Бронник', desc: '15 прямых убийств одной цепочкой улучшают надетый доспех. Смертный враг пилота — Невидимый: удваивает защиту других новых врагов.' },
  Werewolf: { name: 'Перехватчик', desc: 'В конце хода собирает обычных врагов с HP ниже их защиты. Смертный враг пилота — Вампир: может лечиться выше прежнего максимума HP.' },
  Dragonkin: { name: 'Термит', desc: 'Ручное применение навыка поджигает случайного обычного врага. Смертный враг пилота — Стужа: вдвое уменьшает базовую часть урона цепочки.' },
  Changeling: { name: 'Тактик', desc: '«Хоть шерсти клок...»: с каждого особого врага утаскивает заряд в случайный надетый навык — может ткнуть и в уже готовый, но главное не с пустыми руками. Смертный враг пилота — Нестабильный: его телепорт обновляет поле без мечей.' },
};
// Display-only pilot professions; legacy race IDs and all linked bonuses/nemeses remain stable.
export const PILOT_ART_BY_RACE = Object.freeze({
  Human: 'mercenary', Elf: 'biochemist', Dwarf: 'breacher', Sauren: 'quartermaster',
  Faun: 'survivalist', Orc: 'assault', Halfling: 'armorer', Werewolf: 'interceptor',
  Dragonkin: 'thermite', Changeling: 'tactician',
});
export const pilotArtSlug = race => PILOT_ART_BY_RACE[race] || 'mercenary';
export const pilotArtPath = (race, kind = 'portrait') => `miniapp_preview/assets/pilots/${pilotArtSlug(race)}_${kind}.webp`;
export const CLASS_HEAD_ART = Object.freeze(Object.fromEntries(CLASSES.map(cls => [cls.id, `miniapp_preview/assets/mech_head_${cls.id}.webp`])));
export const CLASS_TRAITS = {
  perks: Object.fromEntries([
    ['Unexpected', { name: 'Неожиданность', desc: 'Первые 5 ходов враги пропускают общий залп' }],
    ...CLASSES.filter(c => c.perk !== '—').map(c => [c.perk, { name: c.perkName, desc: c.perkDesc }]),
  ]),
  flaws: Object.fromEntries([
    ['Confused', { name: 'Растерянность', desc: 'Первые 5 ходов прямой урон цепочкой блокируется' }],
    ...CLASSES.filter(c => c.flaw !== '—').map(c => [c.flaw, { name: c.flawName, desc: c.flawDesc }]),
  ]),
};
export function classDefinition(id) {
  return typeof id === 'string' && Object.hasOwn(CLASS_BY_ID, id) ? CLASS_BY_ID[id] : null;
}
export function defaultClassConfig(id) {
  const cls = classDefinition(id);
  if (!cls) return null;
  return { classId: id, race: cls.race,
    perks: [cls.perk === '—' ? null : cls.perk, null, null, null],
    flaws: [cls.flaw === '—' ? null : cls.flaw, null, null, null],
    replacements: Array(20).fill(null) };
}
export function classRules(id) {
  const level = classDefinition(id) ? classLevelOf(id) : 0;
  const editable = id !== 'adventurer' && level > 0;
  return { level, editable, pairSlots: CLASS_PAIR_LEVELS.map(at => editable && level >= at),
    canChangeRace: editable && level >= 5, replacementLimit: editable ? Math.floor(level / 2) * 2 : 0 };
}
export function isRaceUnlocked(race) {
  if (typeof race !== 'string' || !Object.hasOwn(RACE_INFO, race)) return false;
  return race === 'Human' || CLASSES.some(c => c.race === race && classLevelOf(c.id) >= 5);
}
export function isTraitUnlocked(kind, name) {
  if (!Object.hasOwn(CLASS_TRAITS, kind) || typeof name !== 'string' || !Object.hasOwn(CLASS_TRAITS[kind], name)) return false;
  return name === 'Unexpected' || name === 'Confused'
    || CLASSES.some(c => (kind === 'perks' ? c.perk : c.flaw) === name && isClassUnlocked(c.id));
}
export function classEditorInfo(id) {
  const cls = classDefinition(id);
  if (!cls) return null;
  return { id, name: cls.name, ...classRules(id),
    baseSkills: id === 'adventurer'
      ? ALL_SKILLS.filter(s => s.native < 20).sort((a,b) => a.native-b.native).map(s => s.id) : [...cls.pool] };
}
// Loading is tolerant of external/old data. Whitelists, progression gates and
// fixed slots are enforced here too, not just by disabled browser controls.
export function normaliseClassConfig(id, raw) {
  const config = defaultClassConfig(id), rules = classRules(id);
  if (!rules.editable || !raw || typeof raw !== 'object') return config;
  if (rules.canChangeRace && isRaceUnlocked(raw.race)) config.race = raw.race;
  for (const kind of ['flaws', 'perks']) {
    const seen = new Set(config[kind].filter(Boolean));
    for (let i = 1; i < 4; i++) {
      const value = Array.isArray(raw[kind]) ? raw[kind][i] : null;
      if (!rules.pairSlots[i] || !isTraitUnlocked(kind, value) || seen.has(value)) continue;
      if (kind === 'perks' && !config.flaws[i]) continue;
      config[kind][i] = value; seen.add(value);
    }
  }
  let replacements = 0;
  for (let i = 1; i < 20; i++) {
    const value = Array.isArray(raw.replacements) ? raw.replacements[i] : null;
    if (replacements >= rules.replacementLimit || value === CLASS_BY_ID[id].pool[i] || !isSkillUnlocked(value)) continue;
    config.replacements[i] = value; replacements++;
  }
  return config;
}
export function loadClassConfigs() {
  const configs = {};
  try {
    const raw = JSON.parse(profileStorage.getItem(CLASS_CONFIG_KEY));
    if (raw?.version !== 1 || !raw.classes || typeof raw.classes !== 'object' || Array.isArray(raw.classes)) return configs;
    for (const cls of CLASSES) if (Object.hasOwn(raw.classes, cls.id)) configs[cls.id] = normaliseClassConfig(cls.id, raw.classes[cls.id]);
  } catch (e) { /* A broken or unavailable local profile must not block play. */ }
  return configs;
}
export let classConfigs = {};
export function initConfigState() {
  classLevels = loadClassLevels();
  selectedClassId = loadStoredClassId();
  classConfigs = loadClassConfigs();
}
export function getClassConfig(id) {
  return classDefinition(id) ? normaliseClassConfig(id, classConfigs[id]) : null;
}
export function saveClassConfig(id, raw) {
  if (!classDefinition(id) || !classRules(id).editable || !raw || typeof raw !== 'object') return false;
  const next = { ...classConfigs, [id]: normaliseClassConfig(id, raw) };
  try { profileStorage.setItem(CLASS_CONFIG_KEY, JSON.stringify({ version: 1, classes: next })); }
  catch (e) { return false; }
  classConfigs = next;
  scheduleCloudProfileSync();
  return true;
}
export function runClassConfig(state = S) {
  return state?.classConfig || defaultClassConfig(state?.classId || 'adventurer');
}
export function hasPerk(name, state = S) { return typeof name === 'string' && name !== '—' && !!runClassConfig(state)?.perks.includes(name); }
export function hasFlaw(name, state = S) { return typeof name === 'string' && name !== '—' && !!runClassConfig(state)?.flaws.includes(name); }
export function clsRace(state = S) { return runClassConfig(state)?.race || 'Human'; }
export function classSkillPool(state = S) {
  if (state.classId === 'adventurer') return activeSkillDefinitions().filter(s => isSkillUnlocked(s.id)).sort((a,b) => a.native-b.native).map(s => s.id);
  const config = runClassConfig(state), base = CLASS_BY_ID[state.classId].pool, allowRetune = hasRetuneRules();
  return [...new Set(base.map((id, i) => {
    const rep = config.replacements[i];
    return rep && (rep !== 'retune' || allowRetune) ? rep : id;
  }))].sort((a,b) => SKILL_BY_ID[a].native-SKILL_BY_ID[b].native);
}

// concept-art sprites from the catalog (window.SKULL_ART injected by the build)
export const SKULL_ART = (typeof window !== 'undefined' && window.SKULL_ART) || {};

export const RAID_MONSTER_ART = (typeof window !== 'undefined' && window.RAID_MONSTER_ART) || {};
export const RAID_REGIONS = {
  earth: { title: 'Забытый лес', short: 'Лес', element: 'Земля', index: '03' },
  fire: { title: 'Пылающая кузня', short: 'Кузня', element: 'Огонь', index: '01' },
  air: { title: 'Небесный разлом', short: 'Разлом', element: 'Воздух', index: '02' },
  water: { title: 'Затопленный храм', short: 'Храм', element: 'Вода', index: '04' },
};
export const RAID_PORTRAITS = {
  fire: ['fire_spark', 'fire_crab', 'fire_demon', 'fire_dragon'],
  air: ['air_spirit', 'air_storm', 'air_griffin', 'air_dragon'],
  earth: ['earth_golem', 'earth_ent', 'earth_worm', 'earth_crystal'],
  water: ['water_elemental', 'water_octopus', 'water_angler', 'water_dragon'],
};

// Handcrafted luxury magitech skill medallions ("О положенная на бок", 4:3 oval).
// Presentation only: original skill objects, IDs, save data, and effects stay intact.

export const RAID_SKILL_PALETTES = {
  gold:     { c0: '#ffe588', c1: '#b86c12', c2: '#421e05', c3: '#140802', acc: '#fff6c4', rim: '#ffd65e' },
  crimson:  { c0: '#ff964d', c1: '#b81e12', c2: '#4a0907', c3: '#160303', acc: '#ffe0a8', rim: '#ff703d' },
  frost:    { c0: '#a0f8ff', c1: '#1882bd', c2: '#082c50', c3: '#03101f', acc: '#e6fdff', rim: '#66e2ff' },
  emerald:  { c0: '#8cffca', c1: '#148f54', c2: '#063620', c3: '#02130b', acc: '#d8ffea', rim: '#52f0a0' },
  steel:    { c0: '#bce4fc', c1: '#34698f', c2: '#12293e', c3: '#06121c', acc: '#edf8ff', rim: '#88ccf5' },
  amethyst: { c0: '#ebb2ff', c1: '#782ac4', c2: '#2c0e52', c3: '#0f0420', acc: '#fae6ff', rim: '#d482ff' },
  blade:    { c0: '#ffb27a', c1: '#992e24', c2: '#3b1110', c3: '#150606', acc: '#ffead0', rim: '#f78a5c' },
  holy:     { c0: '#fff5c2', c1: '#c48a22', c2: '#462e0b', c3: '#170f03', acc: '#fffef2', rim: '#ffe885' },
  earth:    { c0: '#e6c475', c1: '#755922', c2: '#2d200c', c3: '#120d04', acc: '#fcf0c8', rim: '#e0bb6a' },
  prism:    { c0: '#98f7e0', c1: '#1c6d72', c2: '#0b2c32', c3: '#041316', acc: '#edfffa', rim: '#72f0da' },
};

export const raidSkillGlint = (x, y, r = 5, col = '#ffffff', op = 0.95) =>
  `<path d="M${x} ${y - r} Q${x} ${y} ${x + r} ${y} Q${x} ${y} ${x} ${y + r} Q${x} ${y} ${x - r} ${y} Q${x} ${y} ${x} ${y - r}Z" fill="${col}" opacity="${op}"/>`;

export const RAID_SKILL_ICONS = {
  // 0. Воровство — rogue obsidian-gold domino mask + gleaming minted coin
  steal: {
    p: 'gold',
    art: (u) => `
      <path d="M26 31 C33 20, 46 20, 56 26 C66 20, 79 20, 86 31 C83 44, 72 49, 63 43 L56 38 L49 43 C40 49, 29 44, 26 31 Z" fill="#1b1424" stroke="url(#${u}eg)" stroke-width="2.2" stroke-linejoin="round"/>
      <path d="M34 32 Q42 27.5 48.5 34.5 Q41 38.5 34 32 Z M78 32 Q70 27.5 63.5 34.5 Q71 38.5 78 32 Z" fill="#ffe880" stroke="#7a3e00" stroke-width="0.9"/>
      <circle cx="41.5" cy="33" r="1.8" fill="#ffffff"/>
      <circle cx="70.5" cy="33" r="1.8" fill="#ffffff"/>
      <circle cx="56" cy="54" r="11.5" fill="url(#${u}eg)" stroke="#4a2806" stroke-width="1.8"/>
      <circle cx="56" cy="54" r="7.8" fill="none" stroke="#fff6cc" stroke-width="1.2" opacity="0.9"/>
      <polygon points="56,47.5 60.5,54 56,60.5 51.5,54" fill="#fff8d6" stroke="#8a4f0a" stroke-width="0.9"/>
      ${raidSkillGlint(66, 46, 5.5)}
    `,
  },

  // 1. Мороз — faceted royal 6-point cryo-crystal snowflake
  freeze: {
    p: 'frost',
    art: (u) => `
      <g stroke="#083052" stroke-width="4.4" stroke-linecap="round" opacity="0.55">
        <path d="M56 16 V68 M33.5 29 L78.5 55 M78.5 29 L33.5 55"/>
      </g>
      <g stroke="url(#${u}sv)" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M56 16 V68 M33.5 29 L78.5 55 M78.5 29 L33.5 55"/>
        <path d="M50 22.5 L56 28 L62 22.5 M50 61.5 L56 56 L62 61.5"/>
        <path d="M35.5 36.5 L42.8 34.3 L40.8 27 M76.5 47.5 L69.2 49.7 L71.2 57"/>
        <path d="M76.5 36.5 L69.2 34.3 L71.2 27 M35.5 47.5 L42.8 49.7 L40.8 57"/>
      </g>
      <polygon points="56,30.5 66,36.2 66,47.8 56,53.5 46,47.8 46,36.2" fill="#5eeaff" stroke="#ffffff" stroke-width="1.8"/>
      <polygon points="56,34.5 62.5,38.3 62.5,45.7 56,49.5 49.5,45.7 49.5,38.3" fill="#ebfeff"/>
      <polygon points="56,38 59.5,42 56,46 52.5,42" fill="#1ea4e6"/>
      ${raidSkillGlint(43, 24, 5)} ${raidSkillGlint(72, 57, 4.5)}
    `,
  },

  // 2. Благословение — faceted ruby heart crystal cradled by golden wings
  heal: {
    p: 'emerald',
    art: (u) => `
      <path d="M43 43 C31 42, 22 33, 20 24 C27 26, 33 28, 39 34 C31 34, 25 36, 24 43 C31 45, 37 46, 43 45 Z" fill="url(#${u}eg)" stroke="#4a2b07" stroke-width="1.4" stroke-linejoin="round"/>
      <path d="M69 43 C81 42, 90 33, 92 24 C85 26, 79 28, 73 34 C81 34, 87 36, 88 43 C81 45, 75 46, 69 45 Z" fill="url(#${u}eg)" stroke="#4a2b07" stroke-width="1.4" stroke-linejoin="round"/>
      <path d="M56 65 C43.5 55.5, 35.5 46.5, 35.5 36 C35.5 26.5, 43 21.5, 50 23.5 C53 24.5, 55 27, 56 30 C57 27, 59 24.5, 62 23.5 C69 21.5, 76.5 26.5, 76.5 36 C76.5 46.5, 68.5 55.5, 56 65 Z" fill="#d91e46" stroke="#fff2bc" stroke-width="2"/>
      <polygon points="56,31 68,36 56,59 44,36" fill="#ff5e7e" opacity="0.58"/>
      <path d="M43 33 C44 28.5, 48.5 27.5, 51.5 29.5" fill="none" stroke="#ffe0e8" stroke-width="2.5" stroke-linecap="round"/>
      <polygon points="56,37 60.5,43 56,49 51.5,43" fill="#fffbe8"/>
      ${raidSkillGlint(56, 20, 6.5, '#fff8c8')}
    `,
  },

  // 3. Ремонт — polished steel shield + sculpted golden-steel forge hammer & repair sparks
  repair: {
    p: 'steel',
    art: (u) => `
      <path d="M46 19 L66 25 V42 C66 53, 56 61, 46 65 C36 61, 26 53, 26 42 V25 Z" fill="url(#${u}sv)" stroke="#182c3d" stroke-width="2.2" stroke-linejoin="round"/>
      <path d="M46 24 L60 28.5 V41.5 C60 50, 53 56, 46 59.5 C39 56, 32 50, 32 41.5 V28.5 Z" fill="#1b4869" stroke="url(#${u}eg)" stroke-width="1.6"/>
      <polygon points="46,29 52,41 46,53 40,41" fill="#78e2ff" stroke="#ecfcff" stroke-width="1.1"/>
      <g transform="rotate(-38 71 44)">
        <rect x="67.5" y="34" width="7" height="31" rx="2.5" fill="url(#${u}eg)" stroke="#452406" stroke-width="1.5"/>
        <path d="M56 24 H86 L88 30.5 L86 37 H56 L54 30.5 Z" fill="url(#${u}sv)" stroke="#1c2f40" stroke-width="1.8" stroke-linejoin="round"/>
        <rect x="62" y="26.5" width="18" height="3.2" rx="1.2" fill="#ffffff" opacity="0.78"/>
        <path d="M62 34 H80" stroke="url(#${u}eg)" stroke-width="2"/>
      </g>
      ${raidSkillGlint(80, 24, 6, '#ffe888')} ${raidSkillGlint(62, 22, 4.5, '#fff8cc')}
    `,
  },

  // 4. Контратака — twin curved golden ricochet arrows bouncing off a faceted crystal mirror
  counter: {
    p: 'holy',
    art: (u) => `
      <polygon points="56,15 63.5,42 56,69 48.5,42" fill="#8cf2ff" stroke="#fff9da" stroke-width="1.8" stroke-linejoin="round"/>
      <polygon points="56,21 60,42 56,63 52,42" fill="#ffffff" opacity="0.75"/>
      <path d="M23 29 C32 21, 43 23, 49 34" fill="none" stroke="#472706" stroke-width="6.5" stroke-linecap="round"/>
      <path d="M23 29 C32 21, 43 23, 49 34" fill="none" stroke="url(#${u}eg)" stroke-width="4" stroke-linecap="round"/>
      <path d="M49 34 C41 44, 34 52, 26 55" fill="none" stroke="#472706" stroke-width="6.5" stroke-linecap="round"/>
      <path d="M49 34 C41 44, 34 52, 26 55" fill="none" stroke="url(#${u}eg)" stroke-width="4" stroke-linecap="round"/>
      <polygon points="20,57 32,46 34,60" fill="url(#${u}eg)" stroke="#472706" stroke-width="1.4" stroke-linejoin="round"/>
      <path d="M89 55 C80 63, 69 61, 63 50" fill="none" stroke="#472706" stroke-width="6.5" stroke-linecap="round"/>
      <path d="M89 55 C80 63, 69 61, 63 50" fill="none" stroke="url(#${u}eg)" stroke-width="4" stroke-linecap="round"/>
      <path d="M63 50 C71 40, 78 32, 86 29" fill="none" stroke="#472706" stroke-width="6.5" stroke-linecap="round"/>
      <path d="M63 50 C71 40, 78 32, 86 29" fill="none" stroke="url(#${u}eg)" stroke-width="4" stroke-linecap="round"/>
      <polygon points="92,27 80,38 78,24" fill="url(#${u}eg)" stroke="#472706" stroke-width="1.4" stroke-linejoin="round"/>
      ${raidSkillGlint(56, 42, 7)}
    `,
  },

  // 5. Раскол — fractured steel shield splintering apart with blazing molten crack
  shatter: {
    p: 'crimson',
    art: (u) => `
      <path d="M31 24 L53 19 L50 37 L54 46 L49 63 C39 58, 31 50, 31 40 Z" fill="url(#${u}sv)" stroke="#241010" stroke-width="2" stroke-linejoin="round" transform="translate(-4, 0) rotate(-6 44 42)"/>
      <path d="M59 19 L81 24 V40 C81 50, 73 58, 63 63 L59 46 L63 36 Z" fill="url(#${u}sv)" stroke="#241010" stroke-width="2" stroke-linejoin="round" transform="translate(4, 0) rotate(6 68 42)"/>
      <path d="M56 16 L49.5 35 L60.5 41 L51.5 66 L63.5 44 L54 37 Z" fill="#ffeb7d" stroke="#ff5218" stroke-width="1.5" stroke-linejoin="round"/>
      <polygon points="23,27 30,24 28,32" fill="#ffdc7a" stroke="#4a1408" stroke-width="1"/>
      <polygon points="84,26 90,30 83,33" fill="#ffdc7a" stroke="#4a1408" stroke-width="1"/>
      <polygon points="82,53 89,56 83,60" fill="#ff9e4a" stroke="#4a1408" stroke-width="1"/>
      <polygon points="24,52 31,57 24,59" fill="#ff9e4a" stroke="#4a1408" stroke-width="1"/>
      ${raidSkillGlint(56, 39, 7.5, '#fffbe0')}
    `,
  },

  // 6. Золотое касание — gleaming sword mid-transmutation into cascading gold coins
  goldtouch: {
    p: 'gold',
    art: (u) => `
      <path d="M26 57 L45 38 L52 45 L33 64 Z" fill="url(#${u}sv)" stroke="#291a0a" stroke-width="1.6"/>
      <path d="M23 50 L39 66" stroke="url(#${u}eg)" stroke-width="4.2" stroke-linecap="round"/>
      <path d="M20 65 L28 57" stroke="#6e3e0c" stroke-width="4.5" stroke-linecap="round"/>
      <path d="M43 40 L60 23 L66 23 L66 29 L49 46 Z" fill="url(#${u}eg)" stroke="#4a2806" stroke-width="1.6"/>
      <circle cx="73" cy="27" r="9.5" fill="url(#${u}eg)" stroke="#4a2806" stroke-width="1.7"/>
      <circle cx="73" cy="27" r="6" fill="none" stroke="#fff6cc" stroke-width="1.2"/>
      <circle cx="81" cy="46" r="8.5" fill="url(#${u}eg)" stroke="#4a2806" stroke-width="1.7"/>
      <circle cx="81" cy="46" r="5" fill="none" stroke="#fff6cc" stroke-width="1.1"/>
      <circle cx="64" cy="56" r="7.8" fill="url(#${u}eg)" stroke="#4a2806" stroke-width="1.6"/>
      <circle cx="64" cy="56" r="4.6" fill="none" stroke="#fff6cc" stroke-width="1"/>
      ${raidSkillGlint(56, 29, 7)} ${raidSkillGlint(82, 35, 4.5, '#ffe896')}
    `,
  },

  // 7. Телепорт — swirling magitech arcane vortex portal & luminous central rift
  teleport: {
    p: 'amethyst',
    art: (u) => `
      <ellipse cx="56" cy="42" rx="32" ry="21.5" fill="none" stroke="#cc84ff" stroke-width="2.2" stroke-dasharray="14 6" opacity="0.88"/>
      <path d="M28 44 C30 24, 57 17, 76 26 C87 32, 87 48, 72 56 C56 64, 35 58, 37 44 C39 33, 55 29, 66 34 C73 38, 71 48, 60 51 C51 53, 44 47, 48 41" fill="none" stroke="#2c0b4f" stroke-width="5.5" stroke-linecap="round"/>
      <path d="M28 44 C30 24, 57 17, 76 26 C87 32, 87 48, 72 56 C56 64, 35 58, 37 44 C39 33, 55 29, 66 34 C73 38, 71 48, 60 51 C51 53, 44 47, 48 41" fill="none" stroke="#f2ccff" stroke-width="2.8" stroke-linecap="round"/>
      <circle cx="56" cy="42" r="8.5" fill="#70ebff" opacity="0.52"/>
      <circle cx="56" cy="42" r="4.5" fill="#ffffff"/>
      ${raidSkillGlint(56, 42, 10.5, '#ffffff')} ${raidSkillGlint(32, 26, 4.5, '#ffe8a0')} ${raidSkillGlint(82, 55, 4.5, '#8cf4ff')}
    `,
  },

  // 8. Взрывное зелье — crystal-faceted amber bomb-flask with ornate gold collar & sparkling fuse
  explosive: {
    p: 'crimson',
    art: (u) => `
      <path d="M56 29 C43 29, 35 38.5, 35 50 C35 60.5, 43.5 66.5, 56 66.5 C68.5 66.5, 77 60.5, 77 50 C77 38.5, 69 29, 56 29 Z" fill="#c72812" stroke="url(#${u}eg)" stroke-width="2.2"/>
      <polygon points="56,32 70,43 65,62 47,62 42,43" fill="#ff7f24" opacity="0.85"/>
      <polygon points="56,37 64,46 56,59 48,46" fill="#ffe46e"/>
      <path d="M42 43 L56 32 L70 43 M47 62 L56 32 L65 62" stroke="#fff2b8" stroke-width="0.9" opacity="0.45"/>
      <rect x="47.5" y="21.5" width="17" height="5.5" rx="2" fill="url(#${u}eg)" stroke="#472306" stroke-width="1.3"/>
      <rect x="49.5" y="26.5" width="13" height="4.5" rx="1" fill="url(#${u}eg)" stroke="#472306" stroke-width="1.2"/>
      <path d="M56 21.5 C59 16, 66 15, 73 19.5" fill="none" stroke="#ffe090" stroke-width="2.6" stroke-linecap="round"/>
      <polygon points="76,20 83,13 79,22 87,25 78,25 80,33 74,26 68,29 73,22 69,15" fill="#fff496" stroke="#ff5c1a" stroke-width="1.1"/>
      ${raidSkillGlint(76, 21, 6.5)}
    `,
  },

  // 9. Эликсир — ornate emerald-gold alchemical crystal flask with rising XP star
  elixir: {
    p: 'emerald',
    art: (u) => `
      <path d="M49 23 H63 V31 L76.5 52 C79.5 58, 74.5 65.5, 66 65.5 H46 C37.5 65.5, 32.5 58, 35.5 52 L49 31 Z" fill="#0c482e" stroke="url(#${u}sv)" stroke-width="2.1" stroke-linejoin="round"/>
      <path d="M41.5 46 H70.5 L74.5 53 C76.5 57.5, 72.5 62.5, 65 62.5 H47 C39.5 62.5, 35.5 57.5, 37.5 53 Z" fill="#34ee90"/>
      <path d="M44 48 H68 L62 59.5 H50 Z" fill="#beffdc" opacity="0.68"/>
      <rect x="46.5" y="17.5" width="19" height="5.5" rx="2" fill="url(#${u}eg)" stroke="#3d2205" stroke-width="1.3"/>
      <rect x="49" y="22.8" width="14" height="4.2" rx="1" fill="url(#${u}eg)" stroke="#3d2205" stroke-width="1.2"/>
      <circle cx="50.5" cy="54.5" r="2.2" fill="#ffffff" opacity="0.9"/>
      <circle cx="62.5" cy="51.5" r="1.7" fill="#ffffff" opacity="0.85"/>
      <polygon points="56,31 58.6,37.4 65.5,38 60.2,42.5 61.8,49 56,45.5 50.2,49 51.8,42.5 46.5,38 53.4,37.4" fill="url(#${u}eg)" stroke="#3d2205" stroke-width="1.2" stroke-linejoin="round"/>
      ${raidSkillGlint(74, 30, 5.5, '#fff6b8')}
    `,
  },

  // 10. Затачивание — faceted arcane prism crystal bathed in golden upgrade chevrons
  enchant: {
    p: 'amethyst',
    art: (u) => `
      <polygon points="56,16 71,31 64.5,53.5 56,65 47.5,53.5 41,31" fill="#46ccff" stroke="#fff6cc" stroke-width="2" stroke-linejoin="round"/>
      <polygon points="56,16 63.5,31 56,65 48.5,31" fill="#ccf7ff" opacity="0.82"/>
      <polygon points="41,31 56,37 71,31 56,16" fill="#ffffff" opacity="0.52"/>
      <path d="M26 42 H36 M76 42 H86 M31 25 L38 30 M81 25 L74 30 M31 59 L38 54 M81 59 L74 54" stroke="url(#${u}eg)" stroke-width="2.6" stroke-linecap="round"/>
      <path d="M27 50 L35 42 L27 34 M85 50 L77 42 L85 34" fill="none" stroke="#ffdc72" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
      ${raidSkillGlint(56, 33, 7.5)} ${raidSkillGlint(34, 24, 4.5, '#ffe898')} ${raidSkillGlint(79, 24, 4.5, '#ffe898')}
    `,
  },

  // 11. Рассечение — razor horizontal crescent sword-slash cleaving across a row of 3 squares
  slash: {
    p: 'blade',
    art: (u) => `
      <g fill="#5c1e16" stroke="#c97a4b" stroke-width="1.1" opacity="0.82">
        <rect x="26" y="34" width="14" height="14" rx="2.5"/>
        <rect x="49" y="34" width="14" height="14" rx="2.5"/>
        <rect x="72" y="34" width="14" height="14" rx="2.5"/>
      </g>
      <path d="M18 52 C33 23, 73 19, 94 37 C76 32, 41 39, 24 58 Z" fill="url(#${u}sv)" stroke="#fff7d6" stroke-width="1.7" stroke-linejoin="round"/>
      <path d="M22 49 C38 27, 71 24, 90 36 C73 30, 42 35, 27 53 Z" fill="#ffffff" opacity="0.88"/>
      <path d="M20 41 H92" stroke="#ffd86e" stroke-width="2.2" stroke-linecap="round" opacity="0.9"/>
      ${raidSkillGlint(90, 36, 8)} ${raidSkillGlint(27, 50, 5, '#ffe690')}
    `,
  },

  // 12. Кладовая — overflowing ironbound royal gold treasure chest with turquoise gem
  treasure: {
    p: 'gold',
    art: (u) => `
      <path d="M30 37 C33 22, 79 22, 82 37 Z" fill="#7d4410" stroke="url(#${u}eg)" stroke-width="2"/>
      <path d="M34 37 C40 31, 72 31, 78 37" fill="#ffe066" stroke="#8a4f0a" stroke-width="1"/>
      <circle cx="44" cy="35" r="5" fill="url(#${u}eg)" stroke="#5c3106" stroke-width="1.2"/>
      <circle cx="56" cy="32" r="5.6" fill="url(#${u}eg)" stroke="#5c3106" stroke-width="1.2"/>
      <circle cx="68" cy="35" r="5" fill="url(#${u}eg)" stroke="#5c3106" stroke-width="1.2"/>
      <rect x="29" y="38" width="54" height="25.5" rx="4" fill="#63320a" stroke="url(#${u}eg)" stroke-width="2.4"/>
      <path d="M39 38 V63.5 M73 38 V63.5 M29 48.5 H83" stroke="url(#${u}eg)" stroke-width="2.2"/>
      <rect x="50" y="42.5" width="12" height="13" rx="2.5" fill="url(#${u}eg)" stroke="#3b1d04" stroke-width="1.4"/>
      <polygon points="56,45 59.8,49 56,53 52.2,49" fill="#32eed8" stroke="#ffffff" stroke-width="0.9"/>
      ${raidSkillGlint(56, 23, 6.5)} ${raidSkillGlint(76, 30, 4.5, '#fff0a8')}
    `,
  },

  // 13. Сбор — sword forged via golden transmutation arc into a gleaming steel buckler
  scavenge: {
    p: 'steel',
    art: (u) => `
      <path d="M23 56 L38 24 L43 26 L29 58 Z" fill="url(#${u}sv)" stroke="#1b2d3d" stroke-width="1.6"/>
      <path d="M21 50 L33 56" stroke="url(#${u}eg)" stroke-width="3.4" stroke-linecap="round"/>
      <path d="M42 29 C48 23, 55 24, 58 30" fill="none" stroke="url(#${u}eg)" stroke-width="3.2" stroke-linecap="round"/>
      <polygon points="60,33 52,31 59,24" fill="#ffe68a"/>
      <path d="M70 25 L87 31 V46 C87 55.5, 79 62, 70 65 C61 62, 53 55.5, 53 46 V31 Z" fill="url(#${u}sv)" stroke="#152b3d" stroke-width="2.1"/>
      <path d="M70 30 L82 34.5 V45.5 C82 52.5, 76.5 57.5, 70 60 C63.5 57.5, 58 52.5, 58 45.5 V34.5 Z" fill="#20587d" stroke="url(#${u}eg)" stroke-width="1.5"/>
      <polygon points="70,35.5 75.5,44.5 70,53.5 64.5,44.5" fill="#84eeff" stroke="#ffffff" stroke-width="1.1"/>
      ${raidSkillGlint(70, 44.5, 5.5)}
    `,
  },

  // 14. Обезоруживание — snapped curved enemy skull-horns shattering outward as a gleaming sword rises
  disarm: {
    p: 'blade',
    art: (u) => `
      <path d="M44 33 C34 31, 27 25, 25 18 C21 27, 25 39, 39 43 Z" fill="#f0dfc0" stroke="#3d1712" stroke-width="1.6" stroke-linejoin="round"/>
      <path d="M68 33 C78 31, 85 25, 87 18 C91 27, 87 39, 73 43 Z" fill="#f0dfc0" stroke="#3d1712" stroke-width="1.6" stroke-linejoin="round"/>
      <path d="M35 46 L45 43 L42 54 Z M77 46 L67 43 L70 54 Z" fill="#d98c6c" stroke="#3b1510" stroke-width="1.2"/>
      <polygon points="56,14 62.5,24 60.5,51 51.5,51 49.5,24" fill="url(#${u}sv)" stroke="#241010" stroke-width="1.9" stroke-linejoin="round"/>
      <path d="M56 17 V50" stroke="#ffffff" stroke-width="1.8"/>
      <path d="M43 51 H69 L65.5 55.5 H46.5 Z" fill="url(#${u}eg)" stroke="#472306" stroke-width="1.5"/>
      <rect x="53.3" y="55.5" width="5.4" height="9" rx="1.5" fill="#703810" stroke="url(#${u}eg)" stroke-width="1.3"/>
      <circle cx="56" cy="66.5" r="3.4" fill="url(#${u}eg)" stroke="#472306" stroke-width="1.3"/>
      ${raidSkillGlint(56, 22, 6.5)}
    `,
  },

  // 15. Слепота — blinding radiant 8-ray golden sunburst flare
  dazzle: {
    p: 'holy',
    art: (u) => `
      <polygon points="56,13 60,33 78,20 65,38 89,42 65,46 78,64 60,51 56,71 52,51 34,64 47,46 23,42 47,38 34,20 52,33" fill="url(#${u}eg)" stroke="#5c3608" stroke-width="1.5" stroke-linejoin="round"/>
      <polygon points="56,21 59,36 74,42 59,48 56,63 53,48 38,42 53,36" fill="#fffce4"/>
      <circle cx="56" cy="42" r="8" fill="#ffffff" stroke="#ffda5c" stroke-width="2"/>
      <circle cx="56" cy="42" r="3.5" fill="#fff2a6"/>
      ${raidSkillGlint(33, 25, 4.5)} ${raidSkillGlint(79, 58, 4.5)}
    `,
  },

  // 16. Усиление урона — crossed gleaming greatswords with clean golden upward power crest below tips
  boostdmg: {
    p: 'blade',
    art: (u) => `
      <path d="M27 59 L67 19 L74 19 L74 26 L34 66 Z" fill="url(#${u}sv)" stroke="#260c0c" stroke-width="1.7" stroke-linejoin="round"/>
      <path d="M85 59 L45 19 L38 19 L38 26 L78 66 Z" fill="url(#${u}sv)" stroke="#260c0c" stroke-width="1.7" stroke-linejoin="round"/>
      <path d="M25 51 L39 65 M87 51 L73 65" stroke="url(#${u}eg)" stroke-width="4.2" stroke-linecap="round"/>
      <path d="M44 43 L56 31 L68 43" fill="none" stroke="#3b0c06" stroke-width="7.8" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M44 43 L56 31 L68 43" fill="none" stroke="url(#${u}eg)" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M46 54 L56 44 L66 54" fill="none" stroke="#3b0c06" stroke-width="6.8" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M46 54 L56 44 L66 54" fill="none" stroke="#fff2a6" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/>
      ${raidSkillGlint(56, 30, 6.5)}
    `,
  },

  // 17. Усиление золота — stacked royal gold coins + gleaming double-up chevrons
  boostgold: {
    p: 'gold',
    art: (u) => `
      <ellipse cx="44" cy="56" rx="16" ry="7.5" fill="url(#${u}eg)" stroke="#4a2606" stroke-width="1.6"/>
      <ellipse cx="44" cy="49" rx="16" ry="7.5" fill="url(#${u}eg)" stroke="#4a2606" stroke-width="1.6"/>
      <ellipse cx="44" cy="42" rx="16" ry="7.5" fill="#ffe885" stroke="#4a2606" stroke-width="1.6"/>
      <ellipse cx="44" cy="42" rx="10" ry="4.2" fill="none" stroke="#995b0c" stroke-width="1.2"/>
      <circle cx="67" cy="48" r="14.2" fill="url(#${u}eg)" stroke="#4a2606" stroke-width="1.8"/>
      <circle cx="67" cy="48" r="9.8" fill="none" stroke="#fff6cc" stroke-width="1.3"/>
      <polygon points="67,41 71.5,48 67,55 62.5,48" fill="#fff8d6" stroke="#8f5208" stroke-width="1"/>
      <path d="M56 29 L67 18 L78 29 M59 37 L67 29 L75 37" fill="none" stroke="#452205" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M56 29 L67 18 L78 29 M59 37 L67 29 L75 37" fill="none" stroke="#fff4b0" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
      ${raidSkillGlint(67, 18, 6)}
    `,
  },

  // 18. Усиление лечения — faceted crimson-ruby crystal heart chalice + twin golden rising vitality chevrons
  boosthealth: {
    p: 'emerald',
    art: (u) => `
      <path d="M24 44 L34 34 L44 44 M68 44 L78 34 L88 44" fill="none" stroke="#06301b" stroke-width="5.8" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M24 44 L34 34 L44 44 M68 44 L78 34 L88 44" fill="none" stroke="url(#${u}eg)" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M26 32 L34 24 L42 32 M70 32 L78 24 L86 32" fill="none" stroke="#8cffca" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" opacity="0.9"/>
      <polygon points="56,17 72,33 65,58 56,66 47,58 40,33" fill="#e01e44" stroke="url(#${u}eg)" stroke-width="2.2" stroke-linejoin="round"/>
      <polygon points="56,17 65,33 56,66 47,33" fill="#ff6686" opacity="0.68"/>
      <polygon points="40,33 56,40 72,33 56,17" fill="#ffb8c8" opacity="0.5"/>
      <polygon points="56,34 61.5,42 56,50 50.5,42" fill="#fff6da"/>
      ${raidSkillGlint(56, 20, 6)} ${raidSkillGlint(78, 24, 4.5, '#b8ffe0')}
    `,
  },

  // 19. Усиление брони — crowned fortress tower-shield with luminous azure-gold chevrons
  boostarmour: {
    p: 'steel',
    art: (u) => `
      <path d="M56 17 L78 24 V42 C78 54, 68 62, 56 67 C44 62, 34 54, 34 42 V24 Z" fill="url(#${u}eg)" stroke="#241b0b" stroke-width="2" stroke-linejoin="round"/>
      <path d="M56 22 L73 27.5 V41.5 C73 51, 65 58, 56 62 C47 58, 39 51, 39 41.5 V27.5 Z" fill="#184769" stroke="#a6e0ff" stroke-width="1.4"/>
      <path d="M45 41 L56 31 L67 41 M46 51 L56 42 L66 51" fill="none" stroke="#fff4bd" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M25 36 L31 30 M87 36 L81 30 M24 46 H30 M88 46 H82" stroke="#8ce0ff" stroke-width="2.4" stroke-linecap="round"/>
      ${raidSkillGlint(56, 22, 6)}
    `,
  },

  // 20. Изгнание — radiant celestial purification spear-cross banishing dark mist
  exorcise: {
    p: 'holy',
    art: (u) => `
      <circle cx="56" cy="42" r="20.5" fill="none" stroke="#ffe48c" stroke-width="1.8" stroke-dasharray="6 4" opacity="0.78"/>
      <path d="M35 30 C28 38, 30 50, 39 54 M77 30 C84 38, 82 50, 73 54" fill="none" stroke="#a87eff" stroke-width="3.2" stroke-linecap="round" opacity="0.82"/>
      <polygon points="56,14 61,28 59,67 56,71 53,67 51,28" fill="url(#${u}eg)" stroke="#472806" stroke-width="1.6" stroke-linejoin="round"/>
      <polygon points="34,35 56,31 78,35 56,40" fill="url(#${u}eg)" stroke="#472806" stroke-width="1.6" stroke-linejoin="round"/>
      <polygon points="56,28 63,35.5 56,43 49,35.5" fill="#ffffff" stroke="#c88d24" stroke-width="1.3"/>
      ${raidSkillGlint(56, 35.5, 7)} ${raidSkillGlint(56, 15, 4.5)}
    `,
  },

  // 21. Уничтожение — blazing void-obliteration seal / meteor strike target
  banish: {
    p: 'amethyst',
    art: (u) => `
      <circle cx="56" cy="42" r="22" fill="#21093d" stroke="url(#${u}eg)" stroke-width="2.6"/>
      <circle cx="56" cy="42" r="15" fill="none" stroke="#d88cff" stroke-width="1.8" stroke-dasharray="7 4"/>
      <path d="M38 24 L74 60 M74 24 L38 60" stroke="#240836" stroke-width="7.5" stroke-linecap="round"/>
      <path d="M38 24 L74 60 M74 24 L38 60" stroke="url(#${u}eg)" stroke-width="4.2" stroke-linecap="round"/>
      <path d="M38 24 L74 60 M74 24 L38 60" stroke="#fff7d1" stroke-width="1.4" stroke-linecap="round"/>
      <polygon points="56,33 65,42 56,51 47,42" fill="#ff5ca8" stroke="#ffffff" stroke-width="1.6"/>
      ${raidSkillGlint(56, 42, 7)}
    `,
  },

  // 22. Ловушка — heavy forged steel serrated bear-trap jaws snapping shut around amber trigger plate
  trap: {
    p: 'steel',
    art: (u) => `
      <path d="M24 44 C26 24, 86 24, 88 44" fill="none" stroke="#101d28" stroke-width="7.5" stroke-linecap="round"/>
      <path d="M24 44 C26 24, 86 24, 88 44" fill="none" stroke="url(#${u}sv)" stroke-width="4.2" stroke-linecap="round"/>
      <path d="M24 44 C26 62, 86 62, 88 44" fill="none" stroke="#101d28" stroke-width="7.5" stroke-linecap="round"/>
      <path d="M24 44 C26 62, 86 62, 88 44" fill="none" stroke="url(#${u}sv)" stroke-width="4.2" stroke-linecap="round"/>
      <g fill="url(#${u}sv)" stroke="#12212e" stroke-width="1.2" stroke-linejoin="round">
        <polygon points="35,31 40,42 44,30"/>
        <polygon points="48,28 52,39 56,28"/>
        <polygon points="60,28 64,39 68,28"/>
        <polygon points="71,31 74,42 78,32"/>
        <polygon points="36,56 41,46 45,57"/>
        <polygon points="51,58 56,48 61,58"/>
        <polygon points="67,57 71,46 76,56"/>
      </g>
      <circle cx="24" cy="44" r="4.5" fill="url(#${u}eg)" stroke="#3d2105" stroke-width="1.4"/>
      <circle cx="88" cy="44" r="4.5" fill="url(#${u}eg)" stroke="#3d2105" stroke-width="1.4"/>
      <ellipse cx="56" cy="44" rx="10" ry="6" fill="url(#${u}eg)" stroke="#472606" stroke-width="1.5"/>
      <polygon points="56,40 60,44 56,48 52,44" fill="#ff5524" stroke="#fff4b8" stroke-width="1"/>
      ${raidSkillGlint(56, 44, 5)}
    `,
  },

  // 23. Крупная дичь — golden hunter's crosshair over fierce horned trophy skull
  biggame: {
    p: 'earth',
    art: (u) => `
      <circle cx="56" cy="42" r="22.5" fill="none" stroke="url(#${u}eg)" stroke-width="2.5"/>
      <path d="M56 13 V23 M56 61 V71 M23 42 H35 M77 42 H89" stroke="url(#${u}eg)" stroke-width="2.8" stroke-linecap="round"/>
      <path d="M40 28 C32 23, 30 16, 37 14 C36 19, 41 22, 47 26" fill="url(#${u}eg)" stroke="#452506" stroke-width="1.3" stroke-linejoin="round"/>
      <path d="M72 28 C80 23, 82 16, 75 14 C76 19, 71 22, 65 26" fill="url(#${u}eg)" stroke="#452506" stroke-width="1.3" stroke-linejoin="round"/>
      <path d="M43 37 C43 28, 69 28, 69 37 C69 44, 65 48, 63 54 H49 C47 48, 43 44, 43 37 Z" fill="#f2e6cc" stroke="#3d240b" stroke-width="1.8"/>
      <path d="M47 38 L53 40 L48 44 Z M65 38 L59 40 L64 44 Z" fill="#ff4824"/>
      <path d="M52 50 V55 M56 50 V55 M60 50 V55" stroke="#3d240b" stroke-width="1.5"/>
      ${raidSkillGlint(56, 29, 5, '#ffe888')}
    `,
  },

  // 24. Сокровищница — vaulted golden bank arch & gleaming gold bullion pyramid
  chamber: {
    p: 'gold',
    art: (u) => `
      <path d="M30 62 V38 C30 22, 82 22, 82 38 V62 Z" fill="#2b1404" stroke="url(#${u}eg)" stroke-width="3.2" stroke-linejoin="round"/>
      <path d="M36 60 V39 C36 28, 76 28, 76 39 V60 Z" fill="#522607" stroke="#ffd86e" stroke-width="1.2"/>
      <polygon points="39,58 45,48 56,48 52,58" fill="url(#${u}eg)" stroke="#4a2405" stroke-width="1.3"/>
      <polygon points="54,58 58,48 69,48 73,58" fill="url(#${u}eg)" stroke="#4a2405" stroke-width="1.3"/>
      <polygon points="46,48 51,38 61,38 66,48" fill="#ffe880" stroke="#4a2405" stroke-width="1.3"/>
      <path d="M51 38 H61" stroke="#ffffff" stroke-width="1.8" stroke-linecap="round"/>
      <polygon points="56,21 60,26 56,31 52,26" fill="#46f0dc" stroke="#fff8d6" stroke-width="1.1"/>
      ${raidSkillGlint(56, 37, 6)} ${raidSkillGlint(70, 48, 4)}
    `,
  },

  // 25. Магический меч — glowing arcane crystal greatsword + floating runes
  magicsword: {
    p: 'amethyst',
    art: (u) => `
      <polygon points="79,17 75,30 43,60 36,53 66,21" fill="#6ae8ff" stroke="#ffffff" stroke-width="1.8" stroke-linejoin="round"/>
      <path d="M76 20 L40 56" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round"/>
      <path d="M30 46 L48 64" stroke="url(#${u}eg)" stroke-width="5" stroke-linecap="round"/>
      <path d="M25 65 L37 53" stroke="#52246e" stroke-width="4.5" stroke-linecap="round"/>
      <circle cx="24" cy="66" r="3.8" fill="url(#${u}eg)" stroke="#3d1d06" stroke-width="1.2"/>
      <circle cx="39" cy="55" r="3.5" fill="#ff70e8" stroke="#ffffff" stroke-width="1"/>
      <polygon points="36,27 40,32 36,37 32,32" fill="#ffe888" stroke="#6624a8" stroke-width="1"/>
      <polygon points="77,46 81,51 77,56 73,51" fill="#ffe888" stroke="#6624a8" stroke-width="1"/>
      ${raidSkillGlint(77, 19, 7.5)} ${raidSkillGlint(54, 41, 5, '#ffffff')}
    `,
  },

  // 26. Землетрясение — jagged magma-gold tectonic fracture splitting beveled stone slabs
  earthquake: {
    p: 'earth',
    art: (u) => `
      <polygon points="23,49 33,26 51,33 45,58 27,61" fill="#6e5a3a" stroke="#241a0a" stroke-width="1.8" stroke-linejoin="round"/>
      <polygon points="33,26 51,33 43,44 28,39" fill="#b89b66" opacity="0.75"/>
      <polygon points="61,27 84,31 89,51 67,60 58,42" fill="#5e4c30" stroke="#241a0a" stroke-width="1.8" stroke-linejoin="round"/>
      <polygon points="61,27 84,31 76,42 60,38" fill="#a88b58" opacity="0.75"/>
      <path d="M56 16 L47.5 34 L59.5 41 L46.5 68 L64.5 43 L54 35 L63.5 18 Z" fill="#ffe86b" stroke="#ff5218" stroke-width="1.6" stroke-linejoin="round"/>
      <polygon points="39,18 45,22 38,26" fill="#e2c57e" stroke="#2e200a" stroke-width="1"/>
      <polygon points="73,18 80,22 72,26" fill="#e2c57e" stroke="#2e200a" stroke-width="1"/>
      ${raidSkillGlint(56, 39, 7, '#fffbe0')}
    `,
  },

  // 27. Взрывная броня — steel shield erupting in fiery radial shockwave
  explosivearmour: {
    p: 'crimson',
    art: (u) => `
      <polygon points="56,14 63,24 77,18 75,31 89,37 78,46 86,58 72,57 68,69 56,62 44,69 40,57 26,58 34,46 23,37 37,31 35,18 49,24" fill="#ff942e" stroke="#631206" stroke-width="1.4" stroke-linejoin="round"/>
      <polygon points="56,20 62,28 73,24 71,34 82,39 73,45 78,54 67,53 56,63 45,53 34,54 39,45 30,39 41,34 39,24 50,28" fill="#ffea7c"/>
      <path d="M56 26 L70 31 V44 C70 52, 63 58, 56 61 C49 58, 42 52, 42 44 V31 Z" fill="url(#${u}sv)" stroke="#240b08" stroke-width="2"/>
      <path d="M56 30 L66 33.8 V43.5 C66 49.5, 61 54, 56 56.5 C51 54, 46 49.5, 46 43.5 V33.8 Z" fill="#c92418" stroke="url(#${u}eg)" stroke-width="1.3"/>
      <polygon points="56,35 61,43 56,51 51,43" fill="#fff6b8"/>
      ${raidSkillGlint(56, 43, 6)}
    `,
  },

  // 28. Огненный шар — dynamic swirling solar fireball with flame licks & glowing embers
  fireball: {
    p: 'crimson',
    art: (u) => `
      <path d="M62 15 C61 23, 76 23, 82 37 C86 51, 74 66, 56 67 C37 68, 27 55, 29 41 C31 31, 38 27, 40 19 C44 26, 49 23, 52 17 C55 22, 58 17, 62 15 Z" fill="#ff4214" stroke="#5c0d04" stroke-width="1.8" stroke-linejoin="round"/>
      <path d="M58 22 C63 30, 75 33, 74 45 C73 56, 65 63, 55 63 C43 63, 37 55, 38 45 C39 36, 46 33, 47 26 C51 31, 55 29, 58 22 Z" fill="#ffaa22"/>
      <path d="M44 45 C44 37, 52 33, 58 36 C64 39, 67 47, 63 54 C59 60, 49 60, 45 53 Z" fill="#fff296"/>
      <circle cx="55" cy="47" r="7.5" fill="#ffffff"/>
      <circle cx="30" cy="26" r="2.8" fill="#ffd966"/>
      <circle cx="83" cy="29" r="2.6" fill="#ffd966"/>
      <circle cx="81" cy="57" r="2.3" fill="#ff9e38"/>
      ${raidSkillGlint(55, 47, 7.5)}
    `,
  },

  // 29. Зелье маны — faceted sapphire crystal star-flask matching raid_potion_mana.png
  mana: {
    p: 'frost',
    art: (u) => `
      <path d="M49 23 H63 V29 C74 35, 79 44, 76 54 C73 62, 65 66, 56 66 C47 66, 39 62, 36 54 C33 44, 38 35, 49 29 Z" fill="#1464d4" stroke="#c8f0ff" stroke-width="2" stroke-linejoin="round"/>
      <polygon points="56,31 71,44 65,61 47,61 41,44" fill="#32a4ff" opacity="0.72"/>
      <path d="M41 44 L56 31 L71 44 M47 61 L56 31 L65 61" stroke="#b8eeff" stroke-width="1.1" opacity="0.6"/>
      <rect x="47" y="18" width="18" height="6" rx="2.5" fill="url(#${u}eg)" stroke="#3d2205" stroke-width="1.4"/>
      <rect x="49" y="23.5" width="14" height="5" rx="1" fill="url(#${u}eg)" stroke="#3d2205" stroke-width="1.2"/>
      <polygon points="56,39 58.6,45.5 65.5,46.2 60.2,50.8 61.8,57.5 56,54 50.2,57.5 51.8,50.8 46.5,46.2 53.4,45.5" fill="#e8fbff" stroke="#0d3d85" stroke-width="1.1"/>
      ${raidSkillGlint(43, 39, 5.5)} ${raidSkillGlint(68, 56, 4.5)}
    `,
  },

  // 30. Взлом — razor-sharp curved twin crescent battleaxe cleaving a vertical energy beam
  hack: {
    p: 'blade',
    art: (u) => `
      <path d="M56 15 V69" stroke="#ff8248" stroke-width="9" stroke-linecap="round" opacity="0.26"/>
      <rect x="53" y="17" width="6" height="51" rx="2.2" fill="url(#${u}eg)" stroke="#422006" stroke-width="1.5"/>
      <path d="M53 26 C44 25, 34 21, 26 17 C29 29, 29 41, 26 53 C34 49, 44 45, 53 44 Z" fill="url(#${u}sv)" stroke="#241010" stroke-width="1.9" stroke-linejoin="round"/>
      <path d="M59 26 C68 25, 78 21, 86 17 C83 29, 83 41, 86 53 C78 49, 68 45, 59 44 Z" fill="url(#${u}sv)" stroke="#241010" stroke-width="1.9" stroke-linejoin="round"/>
      <path d="M28 21 C31 30, 31 40, 28 49 M84 21 C81 30, 81 40, 84 49" fill="none" stroke="#ffffff" stroke-width="2.1" stroke-linecap="round"/>
      <polygon points="56,28 61,35 56,42 51,35" fill="#ff5432" stroke="#fff2bc" stroke-width="1.2"/>
      ${raidSkillGlint(84, 21, 5.5)} ${raidSkillGlint(28, 21, 5)}
    `,
  },

  // 31. Воллей — three sleek fanned war-arrows in diagonal volley
  volley: {
    p: 'blade',
    art: (u) => `
      <g stroke-linecap="round" stroke-linejoin="round">
        <path d="M28 53 L64 19 M34 61 L78 24 M45 65 L84 35" stroke="#2b0f0a" stroke-width="5.2"/>
        <path d="M28 53 L64 19 M34 61 L78 24 M45 65 L84 35" stroke="url(#${u}eg)" stroke-width="2.6"/>
        <polygon points="68,16 55,20 62,28" fill="url(#${u}sv)" stroke="#26100a" stroke-width="1.3"/>
        <polygon points="82,21 69,25 76,33" fill="url(#${u}sv)" stroke="#26100a" stroke-width="1.3"/>
        <polygon points="88,32 75,35 81,44" fill="url(#${u}sv)" stroke="#26100a" stroke-width="1.3"/>
        <path d="M24 51 L31 51 L29 58 M30 59 L37 59 L35 66 M41 63 L48 63 L46 70" fill="none" stroke="#ffd880" stroke-width="2.2"/>
      </g>
      ${raidSkillGlint(82, 22, 6)} ${raidSkillGlint(67, 17, 4.5)}
    `,
  },

  // 32. Мазохизм — cursed barbed gold coin cracking into a dark horned crimson skull
  masochism: {
    p: 'earth',
    art: (u) => `
      <circle cx="56" cy="43" r="22" fill="url(#${u}eg)" stroke="#421c06" stroke-width="2"/>
      <circle cx="56" cy="43" r="17.5" fill="#2e110c" stroke="#ff8248" stroke-width="1.3"/>
      <path d="M40 31 C33 25, 32 18, 39 16 C39 21, 43 24, 48 27" fill="url(#${u}eg)" stroke="#3d1706" stroke-width="1.4"/>
      <path d="M72 31 C79 25, 80 18, 73 16 C73 21, 69 24, 64 27" fill="url(#${u}eg)" stroke="#3d1706" stroke-width="1.4"/>
      <path d="M44 41 C44 31, 68 31, 68 41 C68 47, 64 51, 62 56 H50 C48 51, 44 47, 44 41 Z" fill="#e8d6b2" stroke="#36140a" stroke-width="1.7"/>
      <path d="M48 41 L54 43 L49 47 Z M64 41 L58 43 L63 47 Z" fill="#ff2e24"/>
      <path d="M52 52 V57 M56 52 V57 M60 52 V57" stroke="#36140a" stroke-width="1.5"/>
      <path d="M25 43 L34 39 L34 47 Z M87 43 L78 39 L78 47 Z" fill="url(#${u}sv)" stroke="#36140a" stroke-width="1.1"/>
      ${raidSkillGlint(56, 25, 5, '#ffe888')}
    `,
  },

  // 33. Желание — radiant shooting wish-star comet with golden stardust
  wish: {
    p: 'holy',
    art: (u) => `
      <path d="M22 61 C36 56, 46 49, 56 38" fill="none" stroke="#ffdc6b" stroke-width="11" stroke-linecap="round" opacity="0.28"/>
      <path d="M23 59 C36 54, 47 47, 57 38" fill="none" stroke="#fff4bd" stroke-width="4.5" stroke-linecap="round"/>
      <path d="M28 50 C38 46, 46 41, 54 35" fill="none" stroke="#ffe078" stroke-width="2.2" stroke-linecap="round" opacity="0.85"/>
      <polygon points="64,15 69,31 86,33 73,43 77,60 64,50 51,60 55,43 42,33 59,31" fill="url(#${u}eg)" stroke="#522e06" stroke-width="1.7" stroke-linejoin="round"/>
      <polygon points="64,22 67.5,33 79,34.5 70,41.5 73,53 64,46 55,53 58,41.5 49,34.5 60.5,33" fill="#fffbe6"/>
      <circle cx="33" cy="42" r="2.3" fill="#fff8d6"/>
      <circle cx="44" cy="61" r="2.2" fill="#ffe078"/>
      ${raidSkillGlint(64, 38, 7.5)} ${raidSkillGlint(35, 31, 4.5, '#fff8c8')}
    `,
  },

  // 34. Берсерк — twin razor-curved crossed war-axes over pulsing blood-ruby diamond
  berserk: {
    p: 'crimson',
    art: (u) => `
      <path d="M30 62 L76 20 M82 62 L36 20" stroke="#361206" stroke-width="6.5" stroke-linecap="round"/>
      <path d="M30 62 L76 20 M82 62 L36 20" stroke="url(#${u}eg)" stroke-width="3.6" stroke-linecap="round"/>
      <path d="M37 22 C29 22, 24 27, 23 36 C28 38, 34 42, 38 47 L48 34 C45 29, 41 25, 37 22 Z" fill="url(#${u}sv)" stroke="#2b0808" stroke-width="1.8" stroke-linejoin="round"/>
      <path d="M75 22 C83 22, 88 27, 89 36 C84 38, 78 42, 74 47 L64 34 C67 29, 71 25, 75 22 Z" fill="url(#${u}sv)" stroke="#2b0808" stroke-width="1.8" stroke-linejoin="round"/>
      <path d="M27 33 C29 28, 32 25, 36 24 M85 33 C83 28, 80 25, 76 24" fill="none" stroke="#ff5c42" stroke-width="2.2" stroke-linecap="round"/>
      <polygon points="56,28 66,42 56,57 46,42" fill="#e61c38" stroke="#ffe6a0" stroke-width="2" stroke-linejoin="round"/>
      <polygon points="56,33 62,42 56,51 50,42" fill="#ff8ca0" opacity="0.78"/>
      ${raidSkillGlint(56, 38, 6.5)}
    `,
  },

  // 35. Руна — luminous magitech arcane transmutation rune circle
  rune: {
    p: 'amethyst',
    art: (u) => `
      <ellipse cx="56" cy="42" rx="30" ry="22" fill="none" stroke="url(#${u}eg)" stroke-width="2.6"/>
      <ellipse cx="56" cy="42" rx="23" ry="16" fill="none" stroke="#d896ff" stroke-width="1.5" stroke-dasharray="5 3"/>
      <polygon points="56,19 78,54 34,54" fill="none" stroke="#fff2b8" stroke-width="2.3" stroke-linejoin="round"/>
      <polygon points="56,65 34,30 78,30" fill="none" stroke="#88f2ff" stroke-width="2.1" stroke-linejoin="round" opacity="0.9"/>
      <circle cx="56" cy="42" r="7.5" fill="#a84cff" stroke="#ffffff" stroke-width="1.8"/>
      <circle cx="56" cy="19" r="3.4" fill="#ffe888" stroke="#3d175c" stroke-width="1"/>
      <circle cx="78" cy="54" r="3.4" fill="#ffe888" stroke="#3d175c" stroke-width="1"/>
      <circle cx="34" cy="54" r="3.4" fill="#ffe888" stroke="#3d175c" stroke-width="1"/>
      ${raidSkillGlint(56, 42, 6.5)}
    `,
  },

  // 36. Жадность — fierce razor-hooked steel talons seizing a blazing ruby-inlaid gold coin
  greed: {
    p: 'gold',
    art: (u) => `
      <circle cx="56" cy="43" r="16.5" fill="url(#${u}eg)" stroke="#4a2606" stroke-width="2"/>
      <circle cx="56" cy="43" r="11.5" fill="none" stroke="#fff6cc" stroke-width="1.3"/>
      <polygon points="56,34 62,43 56,52 50,43" fill="#e82438" stroke="#fff4bd" stroke-width="1.4"/>
      <path d="M23 30 C27 19, 39 18, 49 27 C41 25, 34 27, 32 34 Z" fill="url(#${u}sv)" stroke="#381b04" stroke-width="1.5" stroke-linejoin="round"/>
      <path d="M22 45 C26 37, 35 36, 43 41 C36 42, 32 45, 31 51 Z" fill="url(#${u}sv)" stroke="#381b04" stroke-width="1.5" stroke-linejoin="round"/>
      <path d="M29 58 C34 51, 41 50, 47 54 C41 56, 37 59, 36 64 Z" fill="url(#${u}sv)" stroke="#381b04" stroke-width="1.5" stroke-linejoin="round"/>
      <path d="M89 30 C85 19, 73 18, 63 27 C71 25, 78 27, 80 34 Z" fill="url(#${u}sv)" stroke="#381b04" stroke-width="1.5" stroke-linejoin="round"/>
      <path d="M90 45 C86 37, 77 36, 69 41 C76 42, 80 45, 81 51 Z" fill="url(#${u}sv)" stroke="#381b04" stroke-width="1.5" stroke-linejoin="round"/>
      <path d="M83 58 C78 51, 71 50, 65 54 C71 56, 75 59, 76 64 Z" fill="url(#${u}sv)" stroke="#381b04" stroke-width="1.5" stroke-linejoin="round"/>
      ${raidSkillGlint(56, 39, 6)}
    `,
  },

  // 37. Последний рубеж — sweeping golden phoenix wings cradling an emerald-and-flame revival aegis
  laststand: {
    p: 'emerald',
    art: (u) => `
      <path d="M56 55 C41 57, 27 47, 20 29 C28 31, 35 35, 41 40 C34 29, 32 22, 36 18 C43 23, 48 31, 52 38 Z" fill="url(#${u}eg)" stroke="#472706" stroke-width="1.5" stroke-linejoin="round"/>
      <path d="M56 55 C71 57, 85 47, 92 29 C84 31, 77 35, 71 40 C78 29, 80 22, 76 18 C69 23, 64 31, 60 38 Z" fill="url(#${u}eg)" stroke="#472706" stroke-width="1.5" stroke-linejoin="round"/>
      <path d="M56 22 L70 29.5 V44 C70 54, 63 60.5, 56 64.5 C49 60.5, 42 54, 42 44 V29.5 Z" fill="#12a85e" stroke="#fff4bd" stroke-width="2.1" stroke-linejoin="round"/>
      <path d="M56 27 L65 32.5 V43.5 C65 50, 61 55, 56 58.5 C51 55, 47 50, 47 43.5 V32.5 Z" fill="#32df88" opacity="0.65"/>
      <path d="M56 32 C60 38, 63 42, 61 48 C59.5 52, 52.5 52, 51 48 C49 42, 52 38, 56 32 Z" fill="#ffe878" stroke="#fffdf0" stroke-width="1.2"/>
      <circle cx="56" cy="45" r="2.6" fill="#ffffff"/>
      ${raidSkillGlint(56, 19, 6.5, '#fff8c8')}
    `,
  },

  // 38. Рывок — armored war-spearhead surging forward with golden velocity streaks
  charge: {
    p: 'blade',
    art: (u) => `
      <path d="M22 30 H44 M18 42 H40 M22 54 H44" stroke="url(#${u}eg)" stroke-width="3.4" stroke-linecap="round"/>
      <path d="M26 24 H36 M26 60 H36" stroke="#fff2b8" stroke-width="2" stroke-linecap="round" opacity="0.82"/>
      <polygon points="89,42 53,21 61,42 53,63" fill="url(#${u}sv)" stroke="#2b100b" stroke-width="2.1" stroke-linejoin="round"/>
      <polygon points="86,42 57,26 64,42 57,58" fill="#ffffff" opacity="0.48"/>
      <polygon points="73,42 41,25 48,42 41,59" fill="url(#${u}eg)" stroke="#452006" stroke-width="1.8" stroke-linejoin="round"/>
      <path d="M51 42 H84" stroke="#ffffff" stroke-width="2" stroke-linecap="round"/>
      ${raidSkillGlint(87, 42, 7.5)}
    `,
  },

  // 39. Спешка — golden winged chronos hourglass glowing with cyan-gold energy
  haste: {
    p: 'holy',
    art: (u) => `
      <path d="M39 40 C28 38, 22 31, 20 24 C27 26, 33 28, 39 33 M73 40 C84 38, 90 31, 92 24 C85 26, 79 28, 73 33" fill="url(#${u}eg)" stroke="#472806" stroke-width="1.5" stroke-linejoin="round"/>
      <rect x="40" y="18" width="32" height="5" rx="2" fill="url(#${u}eg)" stroke="#472806" stroke-width="1.4"/>
      <rect x="40" y="61" width="32" height="5" rx="2" fill="url(#${u}eg)" stroke="#472806" stroke-width="1.4"/>
      <path d="M44 23 H68 C68 33, 60 39, 56 42 C60 45, 68 51, 68 61 H44 C44 51, 52 45, 56 42 C52 39, 44 33, 44 23 Z" fill="#193b52" stroke="#d8f4ff" stroke-width="1.8" stroke-linejoin="round"/>
      <polygon points="48,26 64,26 56,38" fill="#ffe066"/>
      <polygon points="56,47 64,58 48,58" fill="#5ceeff"/>
      <path d="M56 39 V47" stroke="#ffffff" stroke-width="2" stroke-linecap="round"/>
      ${raidSkillGlint(56, 42, 6)}
    `,
  },

  // 40. Шок — jagged electric cryo-plasma thunderbolt with golden sparks
  shock: {
    p: 'frost',
    art: (u) => `
      <path d="M23 38 C32 23, 80 23, 89 38" fill="none" stroke="#8ef4ff" stroke-width="2.2" stroke-dasharray="6 4" opacity="0.82"/>
      <polygon points="62,14 37,44 53,44 47,70 76,36 59,36" fill="#5eeeff" stroke="#ffffff" stroke-width="2" stroke-linejoin="round"/>
      <polygon points="60,20 43,41 56,41 51,61 70,39 57,39" fill="#ffffff" opacity="0.84"/>
      <path d="M26 48 L35 43 M78 27 L87 22 M76 52 L85 56" stroke="#ffe47a" stroke-width="2.4" stroke-linecap="round"/>
      ${raidSkillGlint(61, 17, 6.5)} ${raidSkillGlint(48, 67, 4.5)}
    `,
  },

  // 41. Благоговение — radiant sacred golden-violet mystic eye with celestial rays
  awe: {
    p: 'amethyst',
    art: (u) => `
      <path d="M24 42 C34 25, 78 25, 88 42 C78 59, 34 59, 24 42 Z" fill="#1e0b3a" stroke="url(#${u}eg)" stroke-width="2.6" stroke-linejoin="round"/>
      <path d="M30 42 C39 30, 73 30, 82 42 C73 54, 39 54, 30 42 Z" fill="#6326b0" opacity="0.72"/>
      <circle cx="56" cy="42" r="12" fill="url(#${u}eg)" stroke="#fff8d6" stroke-width="1.6"/>
      <circle cx="56" cy="42" r="7.5" fill="#46e8ff"/>
      <polygon points="56,35 59,42 56,49 53,42" fill="#17062e"/>
      <circle cx="52.5" cy="38.5" r="2.2" fill="#ffffff"/>
      <path d="M56 17 V23 M42 20 L45 25 M70 20 L67 25 M56 61 V67 M42 64 L45 59 M70 64 L67 59" stroke="#ffe68c" stroke-width="2.2" stroke-linecap="round"/>
      ${raidSkillGlint(56, 42, 6, '#ffffff', 0.8)}
    `,
  },

  // 42. Перенастройка — 4-element magitech prism astrolabe compass
  retune: {
    p: 'prism',
    art: (u) => `
      <circle cx="56" cy="42" r="21" fill="#092428" stroke="url(#${u}eg)" stroke-width="2.6"/>
      <circle cx="56" cy="42" r="14.5" fill="none" stroke="#8cf2e0" stroke-width="1.3" stroke-dasharray="5 3"/>
      <path d="M56 15 L60 27 L56 24 L52 27 Z" fill="#ff6633" stroke="#fff0b8" stroke-width="1"/>
      <path d="M83 42 L71 46 L74 42 L71 38 Z" fill="#d8ecff" stroke="#ffffff" stroke-width="1"/>
      <path d="M56 69 L52 57 L56 60 L60 57 Z" fill="#46e078" stroke="#e2ffe8" stroke-width="1"/>
      <path d="M29 42 L41 38 L38 42 L41 46 Z" fill="#32b4ff" stroke="#d8f6ff" stroke-width="1"/>
      <polygon points="56,28 69,42 56,56 43,42" fill="url(#${u}eg)" stroke="#2b1905" stroke-width="1.6" stroke-linejoin="round"/>
      <polygon points="56,33 64,42 56,51 48,42" fill="#78fff0" stroke="#ffffff" stroke-width="1.2"/>
      <circle cx="56" cy="42" r="3.2" fill="#ffffff"/>
      ${raidSkillGlint(56, 42, 6.5)}
    `,
  },
};

export let raidSkillIconUid = 0;

export function raidModuleIcon(id) {
  const spec = RAID_SKILL_ICONS[id] || RAID_SKILL_ICONS.enchant;
  const pal = RAID_SKILL_PALETTES[spec.p] || RAID_SKILL_PALETTES.gold;
  const u = 'rs' + (++raidSkillIconUid) + '_';
  const art = spec.art(u);
  const shadow = art.replace(/fill="(?!none")[^"]*"/g, 'fill="#040709"').replace(/stroke="(?!none")[^"]*"/g, 'stroke="#040709"');
  return `<svg class="module-glyph" data-skill-art="${id}" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 112 84" aria-hidden="true">
  <defs>
    <linearGradient id="${u}gd" x1="10%" y1="4%" x2="90%" y2="96%">
      <stop offset="0%" stop-color="#fffbe0"/>
      <stop offset="16%" stop-color="#f5cf76"/>
      <stop offset="42%" stop-color="#b8822b"/>
      <stop offset="62%" stop-color="#57350e"/>
      <stop offset="82%" stop-color="#d4a348"/>
      <stop offset="100%" stop-color="#ffefb8"/>
    </linearGradient>
    <linearGradient id="${u}gi" x1="88%" y1="94%" x2="12%" y2="6%">
      <stop offset="0%" stop-color="#ffeda8"/>
      <stop offset="32%" stop-color="#a87526"/>
      <stop offset="68%" stop-color="#281606"/>
      <stop offset="100%" stop-color="#613e14"/>
    </linearGradient>
    <linearGradient id="${u}eg" x1="14%" y1="4%" x2="86%" y2="96%">
      <stop offset="0%" stop-color="#fffbdc"/>
      <stop offset="28%" stop-color="#ffd866"/>
      <stop offset="62%" stop-color="#d68c1c"/>
      <stop offset="88%" stop-color="#8c4e0a"/>
      <stop offset="100%" stop-color="#f9cc5c"/>
    </linearGradient>
    <linearGradient id="${u}sv" x1="10%" y1="4%" x2="90%" y2="96%">
      <stop offset="0%" stop-color="#ffffff"/>
      <stop offset="26%" stop-color="#dff0fa"/>
      <stop offset="58%" stop-color="#8da9bf"/>
      <stop offset="85%" stop-color="#4c6478"/>
      <stop offset="100%" stop-color="#d6e8f5"/>
    </linearGradient>
    <radialGradient id="${u}bg" cx="50%" cy="38%" r="58%">
      <stop offset="0%" stop-color="${pal.c0}"/>
      <stop offset="34%" stop-color="${pal.c1}"/>
      <stop offset="76%" stop-color="${pal.c2}"/>
      <stop offset="100%" stop-color="${pal.c3}"/>
    </radialGradient>
    <linearGradient id="${u}gl" x1="48%" y1="0%" x2="52%" y2="100%">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.6"/>
      <stop offset="46%" stop-color="#fff9eb" stop-opacity="0.18"/>
      <stop offset="100%" stop-color="#ffffff" stop-opacity="0"/>
    </linearGradient>
    <clipPath id="${u}cl">
      <ellipse cx="56" cy="42" rx="43.8" ry="30.4"/>
    </clipPath>
  </defs>
  <ellipse cx="56" cy="44.2" rx="52.5" ry="38" fill="#000000" opacity="0.48"/>
  <ellipse cx="56" cy="42" rx="51.2" ry="37" fill="url(#${u}gd)" stroke="#170e04" stroke-width="1.8"/>
  <ellipse cx="56" cy="42" rx="47.2" ry="33.4" fill="#160f08" stroke="#36220a" stroke-width="0.9"/>
  <ellipse cx="56" cy="42" rx="45.8" ry="32.2" fill="url(#${u}gi)"/>
  <g clip-path="url(#${u}cl)">
    <ellipse cx="56" cy="42" rx="44.2" ry="30.8" fill="url(#${u}bg)"/>
    <path d="M10 17 L56 9 L36 75 L8 66 Z" fill="#ffffff" opacity="0.07"/>
    <ellipse cx="56" cy="42" rx="39.8" ry="26.8" fill="none" stroke="${pal.acc}" stroke-width="0.8" stroke-dasharray="3 4" opacity="0.28"/>
    <ellipse cx="56" cy="42" rx="35.5" ry="23.2" fill="none" stroke="${pal.rim}" stroke-width="0.7" opacity="0.22"/>
    <g transform="translate(0, 2.3)" opacity="0.46">${shadow}</g>
    <g>${art}</g>
    <path d="M14 34.5 C20 10.5, 92 10.5, 98 34.5 C83 23.5, 29 23.5, 14 34.5 Z" fill="url(#${u}gl)"/>
    <path d="M22 19 C37 11, 75 11, 90 19" fill="none" stroke="#ffffff" stroke-width="1.6" stroke-linecap="round" opacity="0.65"/>
    <path d="M26 65.8 C41 72.5, 71 72.5, 86 65.8" fill="none" stroke="${pal.rim}" stroke-width="1.7" stroke-linecap="round" opacity="0.6"/>
  </g>
  <ellipse cx="56" cy="42" rx="44.1" ry="30.7" fill="none" stroke="#fff4c4" stroke-width="0.95" opacity="0.48"/>
  <path d="M17 22.5 C32 7, 80 7, 95 22.5" fill="none" stroke="#fffce8" stroke-width="1.5" stroke-linecap="round" opacity="0.76"/>
  <g fill="url(#${u}gd)" stroke="#241506" stroke-width="1.1" stroke-linejoin="round">
    <polygon points="56,2 60.8,6.8 56,11.4 51.2,6.8"/>
    <polygon points="56,72.6 60.8,77.2 56,82 51.2,77.2"/>
    <polygon points="2,42 7,37.5 11.8,42 7,46.5"/>
    <polygon points="110,42 105,37.5 100.2,42 105,46.5"/>
  </g>
  <circle cx="56" cy="6.8" r="1.45" fill="#fffce8"/>
  <circle cx="56" cy="77.2" r="1.25" fill="#ffe89e"/>
  <circle cx="7" cy="42" r="1.35" fill="#fffce8"/>
  <circle cx="105" cy="42" r="1.35" fill="#fffce8"/>
</svg>`;
}

export function raidEmptyModuleIcon() {
  const u = 'rse' + (++raidSkillIconUid) + '_';
  return `<svg class="module-glyph-empty" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 112 84" aria-hidden="true">
  <defs>
    <linearGradient id="${u}gd" x1="12%" y1="6%" x2="88%" y2="94%">
      <stop offset="0%" stop-color="#b5a676"/>
      <stop offset="48%" stop-color="#5d5239"/>
      <stop offset="100%" stop-color="#9a8b60"/>
    </linearGradient>
    <radialGradient id="${u}bg" cx="50%" cy="44%" r="58%">
      <stop offset="0%" stop-color="#1a3531"/>
      <stop offset="70%" stop-color="#0b1f1e"/>
      <stop offset="100%" stop-color="#061212"/>
    </radialGradient>
  </defs>
  <ellipse cx="56" cy="42" rx="50.8" ry="36.6" fill="url(#${u}gd)" stroke="#0c1716" stroke-width="1.6" opacity="0.68"/>
  <ellipse cx="56" cy="42" rx="45.6" ry="31.8" fill="url(#${u}bg)" stroke="#2b423c" stroke-width="1.2"/>
  <ellipse cx="56" cy="42" rx="39.2" ry="26.2" fill="none" stroke="#99b394" stroke-width="0.9" stroke-dasharray="3 5" opacity="0.34"/>
  <path d="M24 19.5 C39 12.5, 73 12.5, 88 19.5" fill="none" stroke="#d9e8d2" stroke-width="1.1" stroke-linecap="round" opacity="0.22"/>
  <path d="M56 30 V54 M44 42 H68" stroke="#a6bfa0" stroke-width="2.6" stroke-linecap="round" opacity="0.54"/>
  <circle cx="56" cy="6.8" r="1.4" fill="#c9ba89" opacity="0.55"/>
  <circle cx="56" cy="77.2" r="1.4" fill="#c9ba89" opacity="0.45"/>
  <circle cx="7" cy="42" r="1.4" fill="#c9ba89" opacity="0.55"/>
  <circle cx="105" cy="42" r="1.4" fill="#c9ba89" opacity="0.55"/>
</svg>`;
}

// Handcrafted luxury magitech trait medallions for all 10 perks and 10 flaws.
export const RAID_TRAIT_ICONS = {
  // ---- 10 PERKS ----
  Unexpected: {
    p: 'prism',
    art: (u) => `
      <path d="M58 17 L35 44 L51 44 L45 67 L77 37 L59 37 Z" fill="url(#${u}eg)" stroke="#241304" stroke-width="2" stroke-linejoin="round"/>
      <path d="M29 27 C23 35, 23 49, 29 57" fill="none" stroke="#9bf8e6" stroke-width="2.4" stroke-linecap="round" opacity="0.8"/>
      <path d="M83 27 C89 35, 89 49, 83 57" fill="none" stroke="#9bf8e6" stroke-width="2.4" stroke-linecap="round" opacity="0.8"/>
      ${raidSkillGlint(69, 25, 5.2)}
    `,
  },
  Strong: {
    p: 'crimson',
    art: (u) => `
      <path d="M36 59 L36 39 C36 35, 41 34, 43 37 L43 31 C43 27, 49 27, 50 31 L50 28 C50 24, 57 24, 58 29 L58 31 C58 27, 65 27, 66 32 L66 35 C68 33, 74 35, 73 41 L71 53 C70 60, 64 64, 56 64 L44 64 C39 64, 36 62, 36 59 Z" fill="url(#${u}eg)" stroke="#2b1204" stroke-width="2" stroke-linejoin="round"/>
      <path d="M43 44 H67 M43 52 H63" stroke="#5a2407" stroke-width="1.8" stroke-linecap="round"/>
      <path d="M26 30 L32 34 M86 30 L80 34 M56 17 V22" stroke="#ffe484" stroke-width="2.2" stroke-linecap="round"/>
      ${raidSkillGlint(74, 24, 4.8)}
    `,
  },
  Gifted: {
    p: 'frost',
    art: (u) => `
      <rect x="49" y="18" width="14" height="6" rx="2" fill="url(#${u}eg)" stroke="#231204" stroke-width="1.6"/>
      <path d="M51 24 V32 L36 54 C33 59, 36 66, 43 66 H69 C76 66, 79 59, 76 54 L61 32 V24 Z" fill="#114678" stroke="url(#${u}sv)" stroke-width="2" stroke-linejoin="round"/>
      <path d="M41 51 C47 47, 65 53, 71 49 L74 55 C76 59, 73 63, 68 63 H44 C39 63, 36 59, 38 55 Z" fill="#46dcff" opacity="0.92"/>
      <circle cx="51" cy="56" r="2.6" fill="#d8fbff"/>
      <circle cx="61" cy="52" r="2" fill="#ffffff"/>
      ${raidSkillGlint(35, 34, 5.2, '#b8f7ff')}
      ${raidSkillGlint(75, 31, 4.4, '#fff8c8')}
    `,
  },
  Agile: {
    p: 'emerald',
    art: (u) => `
      <path d="M25 57 L79 25" stroke="url(#${u}eg)" stroke-width="3.4" stroke-linecap="round"/>
      <polygon points="86,21 71,22 77,33" fill="url(#${u}sv)" stroke="#142b1c" stroke-width="1.6" stroke-linejoin="round"/>
      <path d="M25 57 L21 47 L31 50 Z M25 57 L35 61 L31 51 Z" fill="#8effc8" stroke="#0d3822" stroke-width="1.4" stroke-linejoin="round"/>
      <path d="M26 36 C38 28, 49 26, 60 24 M45 61 C58 56, 70 50, 81 40" fill="none" stroke="#a6ffd6" stroke-width="2" stroke-linecap="round" opacity="0.75"/>
      ${raidSkillGlint(81, 23, 5)}
    `,
  },
  Frugal: {
    p: 'gold',
    art: (u) => `
      <ellipse cx="44" cy="55" rx="16" ry="7.5" fill="url(#${u}eg)" stroke="#3e2105" stroke-width="1.7"/>
      <ellipse cx="44" cy="48" rx="16" ry="7.5" fill="url(#${u}eg)" stroke="#3e2105" stroke-width="1.7"/>
      <ellipse cx="44" cy="41" rx="16" ry="7.5" fill="#ffe68a" stroke="#4a2806" stroke-width="1.7"/>
      <circle cx="67" cy="44" r="14" fill="url(#${u}eg)" stroke="#3e2105" stroke-width="1.9"/>
      <circle cx="67" cy="44" r="9.5" fill="none" stroke="#fff7cf" stroke-width="1.2" opacity="0.85"/>
      <polygon points="67,37 72,44 67,51 62,44" fill="#fff9db" stroke="#7d4708" stroke-width="1"/>
      ${raidSkillGlint(77, 30, 5.4)}
    `,
  },
  Intimidating: {
    p: 'blade',
    art: (u) => `
      <path d="M56 17 C41 17, 31 28, 31 44 L36 62 L56 68 L76 62 L81 44 C81 28, 71 17, 56 17 Z" fill="url(#${u}sv)" stroke="#240b09" stroke-width="2" stroke-linejoin="round"/>
      <path d="M35 37 L56 44 L77 37 L74 47 L56 52 L38 47 Z" fill="#1c0809"/>
      <path d="M40 40 L51 44 L42 46 Z M72 40 L61 44 L70 46 Z" fill="#ff9640"/>
      <path d="M56 17 V68" stroke="url(#${u}eg)" stroke-width="2.2"/>
      <path d="M34 25 L26 17 M78 25 L86 17" stroke="url(#${u}eg)" stroke-width="3" stroke-linecap="round"/>
      ${raidSkillGlint(56, 25, 4.4)}
    `,
  },
  Faithful: {
    p: 'holy',
    art: (u) => `
      <path d="M56 16 V68 M37 35 H75" stroke="url(#${u}eg)" stroke-width="8.5" stroke-linecap="round"/>
      <path d="M56 18 V66 M39 35 H73" stroke="#fffbe0" stroke-width="2.6" stroke-linecap="round"/>
      <circle cx="56" cy="35" r="7" fill="#ffe782" stroke="#6b3e06" stroke-width="1.6"/>
      <path d="M37 22 L43 27 M75 22 L69 27 M37 52 L43 47 M75 52 L69 47" stroke="#fff5bd" stroke-width="2" stroke-linecap="round" opacity="0.85"/>
      ${raidSkillGlint(56, 35, 5.5)}
    `,
  },
  Daring: {
    p: 'amethyst',
    art: (u) => `
      <polygon points="56,16 62.5,31 79,32.5 66,43 70,59 56,50.5 42,59 46,43 33,32.5 49.5,31" fill="url(#${u}eg)" stroke="#2b1206" stroke-width="2" stroke-linejoin="round"/>
      <polygon points="56,23 60,33 70,34 62,41 64.5,51 56,45.5 47.5,51 50,41 42,34 52,33" fill="#fff6c7" opacity="0.72"/>
      <circle cx="56" cy="40" r="4.8" fill="#d982ff" stroke="#421266" stroke-width="1.4"/>
      ${raidSkillGlint(78, 22, 4.8)}
    `,
  },
  Tough: {
    p: 'emerald',
    art: (u) => `
      <path d="M56 17 L79 25 V44 C79 56, 68 64, 56 68 C44 64, 33 56, 33 44 V25 Z" fill="url(#${u}sv)" stroke="#14291b" stroke-width="2.2" stroke-linejoin="round"/>
      <path d="M56 23 L73 29 V43 C73 52, 64 58, 56 62 C48 58, 39 52, 39 43 V29 Z" fill="#124a2e" stroke="url(#${u}eg)" stroke-width="1.6"/>
      <path d="M56 52 C48 46, 44 41, 44 36 C44 32, 47.5 29.5, 51 29.5 C53.4 29.5, 55.2 31, 56 32.8 C56.8 31, 58.6 29.5, 61 29.5 C64.5 29.5, 68 32, 68 36 C68 41, 64 46, 56 52 Z" fill="#5ff2a5" stroke="#08301a" stroke-width="1.4"/>
      ${raidSkillGlint(66, 32, 4.6)}
    `,
  },
  Cunning: {
    p: 'amethyst',
    art: (u) => `
      <circle cx="56" cy="43" r="18" fill="none" stroke="url(#${u}eg)" stroke-width="4.2"/>
      <circle cx="56" cy="43" r="13.5" fill="#1e0b38" stroke="#d89eff" stroke-width="1.2"/>
      <path d="M56 21 V26 M56 60 V65 M34 43 H39 M73 43 H78" stroke="url(#${u}eg)" stroke-width="3" stroke-linecap="round"/>
      <path d="M56 43 L56 32 M56 43 L65 46" stroke="#fff3b5" stroke-width="2.5" stroke-linecap="round"/>
      <path d="M74 28 A22 22 0 0 1 78 52" fill="none" stroke="#9bf8ff" stroke-width="2.4" stroke-linecap="round"/>
      <polygon points="82,53 74,52 79,45" fill="#9bf8ff"/>
      ${raidSkillGlint(40, 27, 4.6)}
    `,
  },
  // ---- 10 FLAWS ----
  Confused: {
    p: 'amethyst',
    art: (u) => `
      <path d="M56 42 C56 36, 64 36, 64 42 C64 51, 46 52, 46 41 C46 28, 69 27, 71 42 C72 56, 54 65, 41 58" fill="none" stroke="#ff9ee8" stroke-width="3.2" stroke-linecap="round"/>
      <circle cx="35" cy="30" r="3" fill="#ffd4f5"/>
      <circle cx="78" cy="54" r="2.6" fill="#ffd4f5"/>
      <path d="M36 53 L42 47 M72 26 L77 32" stroke="#f578b4" stroke-width="2.2" stroke-linecap="round"/>
    `,
  },
  Reckless: {
    p: 'crimson',
    art: (u) => `
      <path d="M35 24 L53 19 L49 41 L55 50 L49 65 C40 60, 34 52, 34 42 Z" fill="url(#${u}sv)" stroke="#240908" stroke-width="1.9" stroke-linejoin="round"/>
      <path d="M59 19 L77 24 L78 42 C78 52, 72 60, 62 65 L65 49 L58 40 Z" fill="url(#${u}sv)" stroke="#240908" stroke-width="1.9" stroke-linejoin="round"/>
      <path d="M57 16 L49 39 L60 44 L51 68" fill="none" stroke="#ff6b4a" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
    `,
  },
  Frail: {
    p: 'crimson',
    art: (u) => `
      <path d="M54 64 C37 53, 30 43, 30 34 C30 25, 37 20, 44 20 C49 20, 52.5 22.8, 54.5 26.5 L50 38 L56 46 L51 56 Z" fill="#c92836" stroke="#290609" stroke-width="1.9" stroke-linejoin="round"/>
      <path d="M58 64 C75 53, 82 43, 82 34 C82 25, 75 20, 68 20 C63 20, 59.5 22.8, 57.5 26.5 L54 37 L61 45 L56 56 Z" fill="#991a26" stroke="#290609" stroke-width="1.9" stroke-linejoin="round"/>
      <path d="M56 24 L51 38 L59 46 L53 64" fill="none" stroke="#ffd8b8" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
    `,
  },
  Slim: {
    p: 'steel',
    art: (u) => `
      <path d="M37 22 H75 L70 62 L56 67 L42 62 Z" fill="#3a4c5e" stroke="#121820" stroke-width="2" stroke-linejoin="round"/>
      <path d="M44 22 L47 64 M68 22 L65 64" stroke="#859eb5" stroke-width="1.4" opacity="0.6"/>
      <path d="M36 40 L52 44 L59 38 L76 42" fill="none" stroke="#ff7c6e" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
      <polygon points="55,34 61,44 51,47" fill="#180a0c"/>
    `,
  },
  Clumsy: {
    p: 'earth',
    art: (u) => `
      <path d="M32 30 L52 24 L48 56 L36 59 Z" fill="url(#${u}eg)" stroke="#291206" stroke-width="1.9" stroke-linejoin="round" transform="rotate(-12 42 42)"/>
      <path d="M60 25 L80 31 L76 60 L63 56 Z" fill="url(#${u}eg)" stroke="#291206" stroke-width="1.9" stroke-linejoin="round" transform="rotate(14 70 42)"/>
      <path d="M54 20 L57 64" stroke="#ff8266" stroke-width="2.2" stroke-dasharray="4 3" stroke-linecap="round"/>
    `,
  },
  Zealous: {
    p: 'blade',
    art: (u) => `
      <path d="M40 20 H72 L60 42 L72 64 H40 L52 42 Z" fill="#2a0d0e" stroke="url(#${u}eg)" stroke-width="2.2" stroke-linejoin="round"/>
      <polygon points="45,24 67,24 56,39" fill="#ff7c3a"/>
      <polygon points="56,46 66,61 46,61" fill="#ff3e30"/>
      <path d="M77 27 L85 27 M79 34 L87 34 M77 41 L84 41" stroke="#ff9a62" stroke-width="2.2" stroke-linecap="round"/>
    `,
  },
  Cautious: {
    p: 'steel',
    art: (u) => `
      <path d="M29 58 L59 34 L67 27 L72 32 L64 40 L35 63 Z" fill="url(#${u}sv)" stroke="#171f26" stroke-width="1.8" stroke-linejoin="round"/>
      <path d="M62 24 L81 44" stroke="#ff7c66" stroke-width="3.2" stroke-linecap="round"/>
      <path d="M71 21 L76 26 M78 30 L84 32" stroke="#ffd28a" stroke-width="2" stroke-linecap="round"/>
      <rect x="26" y="54" width="12" height="5" rx="1.5" transform="rotate(42 32 56)" fill="url(#${u}eg)" stroke="#2b1405" stroke-width="1.4"/>
    `,
  },
  Cocky: {
    p: 'amethyst',
    art: (u) => `
      <path d="M32 54 L37 30 L48 41 L56 24 L64 41 L75 30 L80 54 Z" fill="url(#${u}eg)" stroke="#2a1106" stroke-width="2" stroke-linejoin="round" transform="rotate(14 56 42)"/>
      <path d="M30 27 L82 59" stroke="#ff5c66" stroke-width="3.2" stroke-linecap="round"/>
    `,
  },
  Noisy: {
    p: 'crimson',
    art: (u) => `
      <path d="M56 20 C45 20, 39 29, 39 42 L34 55 H78 L73 42 C73 29, 67 20, 56 20 Z" fill="url(#${u}eg)" stroke="#2b1106" stroke-width="2" stroke-linejoin="round"/>
      <circle cx="56" cy="59" r="4.5" fill="#ff7b54" stroke="#2b1106" stroke-width="1.5"/>
      <path d="M27 32 C22 39, 22 47, 27 54 M85 32 C90 39, 90 47, 85 54" fill="none" stroke="#ff9678" stroke-width="2.4" stroke-linecap="round"/>
    `,
  },
  Sneaky: {
    p: 'blade',
    art: (u) => `
      <path d="M24 41 C31 31, 44 31, 51 41 C44 48, 31 48, 24 41 Z M61 41 C68 31, 81 31, 88 41 C81 48, 68 48, 61 41 Z" fill="#1a0609" stroke="#d4625a" stroke-width="1.8"/>
      <ellipse cx="38" cy="40" rx="5.5" ry="4" fill="#ff6648"/>
      <ellipse cx="74" cy="40" rx="5.5" ry="4" fill="#ff6648"/>
      <rect x="37" y="36.5" width="2" height="7" rx="1" fill="#1a0609"/>
      <rect x="73" y="36.5" width="2" height="7" rx="1" fill="#1a0609"/>
      <path d="M47 56 H65" stroke="#ff927a" stroke-width="2.2" stroke-linecap="round" opacity="0.7"/>
    `,
  },
};

export function raidTraitIcon(kind, id) {
  const isFlaw = kind === 'flaws';
  const u = 'rt' + (++raidSkillIconUid) + '_';
  if (!id || !RAID_TRAIT_ICONS[id]) {
    const accent = isFlaw ? '#d87a72' : '#d8c27c';
    const ring = isFlaw ? '#8c3f3d' : '#7b6c46';
    const bg0 = isFlaw ? '#2b1316' : '#142c28';
    const bg1 = isFlaw ? '#15080a' : '#0a1816';
    return `<svg class="module-glyph ce-trait-svg is-empty" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 112 84" aria-hidden="true">
      <defs>
        <radialGradient id="${u}bg" cx="50%" cy="42%" r="58%">
          <stop offset="0%" stop-color="${bg0}"/><stop offset="100%" stop-color="${bg1}"/>
        </radialGradient>
      </defs>
      <ellipse cx="56" cy="42" rx="50" ry="36" fill="none" stroke="${ring}" stroke-width="2.4" opacity="0.7"/>
      <ellipse cx="56" cy="42" rx="44.8" ry="31.2" fill="url(#${u}bg)" stroke="${ring}" stroke-width="1.1"/>
      <ellipse cx="56" cy="42" rx="38.5" ry="25.5" fill="none" stroke="${accent}" stroke-width="1" stroke-dasharray="4 5" opacity="0.38"/>
      ${isFlaw
        ? `<path d="M43 42 H69" stroke="${accent}" stroke-width="3.4" stroke-linecap="round" opacity="0.72"/>`
        : `<path d="M56 29 V55 M43 42 H69" stroke="${accent}" stroke-width="3.4" stroke-linecap="round" opacity="0.72"/>`}
    </svg>`;
  }
  const spec = RAID_TRAIT_ICONS[id];
  const pal = RAID_SKILL_PALETTES[spec.p] || RAID_SKILL_PALETTES.gold;
  const art = spec.art(u);
  const shadow = art.replace(/fill="(?!none")[^"]*"/g, 'fill="#040709"').replace(/stroke="(?!none")[^"]*"/g, 'stroke="#040709"');
  const rimStops = isFlaw
    ? `<stop offset="0%" stop-color="#ffd9cc"/><stop offset="18%" stop-color="#d67363"/><stop offset="46%" stop-color="#872b28"/><stop offset="68%" stop-color="#360c0e"/><stop offset="86%" stop-color="#b85046"/><stop offset="100%" stop-color="#f7beae"/>`
    : `<stop offset="0%" stop-color="#fffbe0"/><stop offset="16%" stop-color="#f5cf76"/><stop offset="42%" stop-color="#b8822b"/><stop offset="62%" stop-color="#57350e"/><stop offset="82%" stop-color="#d4a348"/><stop offset="100%" stop-color="#ffefb8"/>`;
  const innerStops = isFlaw
    ? `<stop offset="0%" stop-color="#f2a090"/><stop offset="36%" stop-color="#7c2524"/><stop offset="72%" stop-color="#1e0607"/><stop offset="100%" stop-color="#4d1616"/>`
    : `<stop offset="0%" stop-color="#ffeda8"/><stop offset="32%" stop-color="#a87526"/><stop offset="68%" stop-color="#281606"/><stop offset="100%" stop-color="#613e14"/>`;
  const studFill = isFlaw ? '#ffd8cc' : '#fffce8';
  return `<svg class="module-glyph ce-trait-svg" data-trait-art="${id}" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 112 84" aria-hidden="true">
  <defs>
    <linearGradient id="${u}gd" x1="10%" y1="4%" x2="90%" y2="96%">${rimStops}</linearGradient>
    <linearGradient id="${u}gi" x1="88%" y1="94%" x2="12%" y2="6%">${innerStops}</linearGradient>
    <linearGradient id="${u}eg" x1="14%" y1="4%" x2="86%" y2="96%">
      <stop offset="0%" stop-color="#fffbdc"/><stop offset="28%" stop-color="#ffd866"/><stop offset="62%" stop-color="#d68c1c"/><stop offset="88%" stop-color="#8c4e0a"/><stop offset="100%" stop-color="#f9cc5c"/>
    </linearGradient>
    <linearGradient id="${u}sv" x1="10%" y1="4%" x2="90%" y2="96%">
      <stop offset="0%" stop-color="#ffffff"/><stop offset="26%" stop-color="#dff0fa"/><stop offset="58%" stop-color="#8da9bf"/><stop offset="85%" stop-color="#4c6478"/><stop offset="100%" stop-color="#d6e8f5"/>
    </linearGradient>
    <radialGradient id="${u}bg" cx="50%" cy="38%" r="58%">
      <stop offset="0%" stop-color="${pal.c0}"/><stop offset="34%" stop-color="${pal.c1}"/><stop offset="76%" stop-color="${pal.c2}"/><stop offset="100%" stop-color="${pal.c3}"/>
    </radialGradient>
    <linearGradient id="${u}gl" x1="48%" y1="0%" x2="52%" y2="100%">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.58"/><stop offset="46%" stop-color="#fff9eb" stop-opacity="0.16"/><stop offset="100%" stop-color="#ffffff" stop-opacity="0"/>
    </linearGradient>
    <clipPath id="${u}cl"><ellipse cx="56" cy="42" rx="43.8" ry="30.4"/></clipPath>
  </defs>
  <ellipse cx="56" cy="44.2" rx="52.5" ry="38" fill="#000000" opacity="0.48"/>
  <ellipse cx="56" cy="42" rx="51.2" ry="37" fill="url(#${u}gd)" stroke="#170e04" stroke-width="1.8"/>
  <ellipse cx="56" cy="42" rx="47.2" ry="33.4" fill="#160f08" stroke="#36220a" stroke-width="0.9"/>
  <ellipse cx="56" cy="42" rx="45.8" ry="32.2" fill="url(#${u}gi)"/>
  <g clip-path="url(#${u}cl)">
    <ellipse cx="56" cy="42" rx="44.2" ry="30.8" fill="url(#${u}bg)"/>
    <path d="M10 17 L56 9 L36 75 L8 66 Z" fill="#ffffff" opacity="0.07"/>
    <ellipse cx="56" cy="42" rx="39.8" ry="26.8" fill="none" stroke="${pal.acc}" stroke-width="0.8" stroke-dasharray="3 4" opacity="0.28"/>
    <g transform="translate(0, 2.2)" opacity="0.46">${shadow}</g>
    <g>${art}</g>
    <path d="M14 34.5 C20 10.5, 92 10.5, 98 34.5 C83 23.5, 29 23.5, 14 34.5 Z" fill="url(#${u}gl)"/>
    <path d="M22 19 C37 11, 75 11, 90 19" fill="none" stroke="#ffffff" stroke-width="1.5" stroke-linecap="round" opacity="0.62"/>
    <path d="M26 65.8 C41 72.5, 71 72.5, 86 65.8" fill="none" stroke="${pal.rim}" stroke-width="1.6" stroke-linecap="round" opacity="0.56"/>
  </g>
  <ellipse cx="56" cy="42" rx="44.1" ry="30.7" fill="none" stroke="${studFill}" stroke-width="0.9" opacity="0.45"/>
  <g fill="url(#${u}gd)" stroke="#241506" stroke-width="1.1" stroke-linejoin="round">
    <polygon points="56,2 60.8,6.8 56,11.4 51.2,6.8"/>
    <polygon points="56,72.6 60.8,77.2 56,82 51.2,77.2"/>
    <polygon points="2,42 7,37.5 11.8,42 7,46.5"/>
    <polygon points="110,42 105,37.5 100.2,42 105,46.5"/>
  </g>
  <circle cx="56" cy="6.8" r="1.4" fill="${studFill}"/>
  <circle cx="56" cy="77.2" r="1.25" fill="${studFill}"/>
  <circle cx="7" cy="42" r="1.35" fill="${studFill}"/>
  <circle cx="105" cy="42" r="1.35" fill="${studFill}"/>
</svg>`;
}
// The six silhouettes correspond to the existing weapon name pool, NOT
// new item types. A shop card resolves its OWN item; a tile resolves the worn
// item. Existing suffixIndex/appearance already survive save-v1. No new roll,
// saved field, rarity or stat is needed to keep the two views in agreement.
export const RAID_WEAPON_ART = [
  { id: 'techno-rusted-blade-v2', src: 'data:image/webp;base64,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' },
  { id: 'techno-sabre-v2', src: 'data:image/webp;base64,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' },
  { id: 'techno-mace-v2', src: 'data:image/webp;base64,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' },
  { id: 'techno-hammer-v2', src: 'data:image/webp;base64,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' },
  { id: 'techno-axe-v2', src: 'data:image/webp;base64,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' },
  { id: 'techno-guard-blade-v2', src: 'data:image/webp;base64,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' },
];
export const RAID_SHIELD_ART = [
  { id: 'plank-splinter', src: 'miniapp_preview/assets/raid_shield_0.webp' },
  { id: 'bronze-buckler', src: 'miniapp_preview/assets/raid_shield_1.webp' },
  { id: 'sun-tower', src: 'miniapp_preview/assets/raid_shield_2.webp' },
  { id: 'emerald-fortress', src: 'miniapp_preview/assets/raid_shield_3.webp' },
  { id: 'rune-barrier', src: 'miniapp_preview/assets/raid_shield_4.webp' },
];
export function raidShieldVisual(item = S?.equipment?.find(entry => entry.slot === 'shield')) {
  const appearance = Number.isInteger(item?.appearance) && item.appearance >= 160 && item.appearance < 240 ? item.appearance : 160;
  const suffix = Number.isInteger(item?.suffixIndex) && item.suffixIndex >= 0 ? item.suffixIndex : 0;
  const art = RAID_SHIELD_ART[suffix % ITEM_NAMES.shield.length];
  const finish = `hue-rotate(${(appearance % 20 - 10) * 1.5}deg) saturate(.96) brightness(${(.94 + Math.floor((appearance - 160) / 20) * .035).toFixed(2)})`;
  return { src: art.src, id: art.id, key: art.id + ':' + appearance, style: '--shield-finish:' + finish };
}
export function raidShieldTexture(className, item) {
  const art = raidShieldVisual(item);
  return `<img class="${className} shield-texture" data-shield-art="${art.id}" data-shield-key="${art.key}" src="${art.src}" style="${art.style}" alt="" aria-hidden="true" draggable="false" decoding="async">`;
}
export function syncRaidShieldTexture(image) {
  if (!image) return;
  const art = raidShieldVisual();
  if (image.dataset.shieldKey === art.key) return;
  if (image.getAttribute('src') !== art.src) image.setAttribute('src', art.src);
  image.dataset.shieldArt = art.id; image.dataset.shieldKey = art.key;
  image.setAttribute('style', art.style);
}
export const RAID_WEAPON_BLOB_URLS = new Map();
export function raidWeaponSrc(art) {
  if (!art || typeof art.src !== 'string' || !art.src.startsWith('data:image/webp;base64,')) return art?.src || '';
  const cached = RAID_WEAPON_BLOB_URLS.get(art.id);
  if (cached) return cached;
  const ua = typeof navigator !== 'undefined' && typeof navigator.userAgent === 'string' ? navigator.userAgent : '';
  if (/jsdom/i.test(ua) || typeof URL !== 'function' || typeof URL.createObjectURL !== 'function' || typeof Blob !== 'function' || typeof atob !== 'function') {
    return art.src;
  }
  try {
    const bin = atob(art.src.slice('data:image/webp;base64,'.length));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const url = URL.createObjectURL(new Blob([bytes], { type: 'image/webp' }));
    RAID_WEAPON_BLOB_URLS.set(art.id, url);
    return url;
  } catch (e) {
    return art.src;
  }
}
export function raidWeaponVisual(item = S?.equipment?.find(entry => entry.slot === 'weapon')) {
  const appearance = Number.isInteger(item?.appearance) && item.appearance >= 0 && item.appearance < 80 ? item.appearance : 0;
  const suffix = Number.isInteger(item?.suffixIndex) && item.suffixIndex >= 0 ? item.suffixIndex : 0;
  const art = RAID_WEAPON_ART[suffix % RAID_WEAPON_ART.length]; // same order as ITEM_NAMES.weapon
  const src = raidWeaponSrc(art);
  // A stable metal finish, not an elemental tint or a quality/stat promise.
  // Upgrading mods cannot repaint a weapon. Equal appearances may look alike.
  const finish = `hue-rotate(${(appearance % 20 - 10) * 1.5}deg) saturate(.9) brightness(${(.94 + Math.floor(appearance / 20) * .04).toFixed(2)})`;
  const finishStyle = '--weapon-finish:' + finish;
  return { src, id: art.id, key: art.id + ':' + appearance, finishStyle, style: finishStyle + ';--weapon-mask:url(' + src + ')' };
}
export function raidWeaponTexture(className, item) {
  const art = raidWeaponVisual(item);
  if (className === 'weapon-glint') {
    return `<span class="weapon-glint" data-weapon-art="${art.id}" data-weapon-key="${art.key}" style="${art.style}" aria-hidden="true"></span>`;
  }
  return `<img class="${className} weapon-texture" data-weapon-art="${art.id}" data-weapon-key="${art.key}" src="${art.src}" style="${art.finishStyle}" alt="" aria-hidden="true" draggable="false" decoding="async">`;
}
export function syncRaidWeaponTexture(node) {
  if (!node) return;
  const art = raidWeaponVisual();
  if (node.dataset.weaponKey === art.key) return;
  // Change only the worn image/finish, never rebuild a surviving orb, its
  // material, ice or image node. A purchase is not a fall/destruction event.
  if (node.tagName === 'IMG' && node.getAttribute('src') !== art.src) node.setAttribute('src', art.src);
  node.dataset.weaponArt = art.id; node.dataset.weaponKey = art.key;
  node.setAttribute('style', node.tagName === 'IMG' ? art.finishStyle : art.style);
}
export const RAID_EQUIPMENT_SHAPES = {
  helmet: '<path d="M5 27V14C5-2 27-2 27 14v13l-8 3v-9h-6v9Z" fill="#758e83"/><path d="m7 12 9 4 9-4-3 8H10Z" fill="#102c2c"/><path d="M16 3v8m-7 16 2-4m12 4-2-4"/>',
  armour: '<path d="M11 3h10l7 5-4 8-3-2v15H11V14l-3 2-4-8Z" fill="#566f64"/><path d="m11 3 5 6 5-6M9 12l7 5 7-5m-12 9h10m-10 5h10"/><path d="m16 11 4 5-4 6-4-6Z" fill="#9fd7be"/>',
  shield: '<path d="m16 2 12 5v11c0 5-7 10-12 13C11 28 4 23 4 18V7Z" fill="#526e65"/><path d="m16 6 8 3v9c0 4-5 7-8 9-3-2-8-5-8-9V9Z" fill="#163d3c"/><path d="m16 10 5 7-5 7-5-7Z" fill="#a8d9c1"/>',
  accessory: '<path d="M6 3c0 12 20 12 20 0M13 12h6v5h-6Z" fill="none"/><path d="m16 15 9 7-9 9-9-9Z" fill="#a1aa75"/><path d="m16 19 4 4-4 4-4-4Z" fill="#b6e2c5"/>',
};
export function raidItemIcon(slot, item) {
  if (slot === 'weapon') return raidWeaponTexture('equipment-glyph', item);
  if (slot === 'shield') return raidShieldTexture('equipment-glyph', item);
  return `<svg class="equipment-glyph" viewBox="0 0 32 34" fill="none" stroke="#c7b57e" stroke-width="1.2" stroke-linejoin="round" aria-hidden="true">${RAID_EQUIPMENT_SHAPES[slot] || RAID_EQUIPMENT_SHAPES.shield}</svg>`;
}
export function raidAchievementAvailable(id) { return !!ACHIEVEMENTS[id]; }

export const RAID_MODE_INFO = {
  classic: {
    short: 'Не оглядываясь',
    desc: '<b>Не оглядываясь:</b> классический бесконечный рейд — качайся, собирай снаряжение и заходи так далеко, как сможешь!',
  },
  sprint: {
    short: 'Спринт · 100 ходов',
    desc: '<b>Спринт (100 ходов):</b> ресурсы ×2, навыки сразу 5 ур. — продержись 100 ходов до победы и ×2 к очкам!',
  },
  pretzel: {
    short: 'Крендель',
    desc: '<b>Крендель:</b> закручивай цепочку крест-накрест ✕ по диагонали — очки дают только за перекрёстки (100 HP).',
  },
};
export function normaliseRaidMode(value) {
  return value === 'sprint' || value === 'pretzel' ? value : 'classic';
}
export function readSavedRaidMode() {
  const sel = qs('#mode-select');
  if (sel && (sel.value === 'sprint' || sel.value === 'pretzel' || sel.value === 'classic')) return sel.value;
  try { return normaliseRaidMode(profileStorage.getItem('raid:mode')); } catch (e) { return 'classic'; }
}
export function syncRaidModeUi(mode, persist = false) {
  const next = normaliseRaidMode(mode);
  const sel = qs('#mode-select');
  if (sel && sel.value !== next) sel.value = next;
  for (const btn of qsa('.mode-pill[data-raid-mode]')) {
    const m = btn.dataset.raidMode;
    btn.setAttribute('aria-pressed', String(m === next));
    const hasLive = !!(S && !S.over && normalizeRunMode(S.mode) === m);
    const slot = hasLive ? { mode: m, turn: S.turn } : savedRunInfo(m);
    btn.classList.toggle('has-save', !!slot);
    if (slot) btn.dataset.saveTag = formatRunProgressShort(m, slot.turn);
    else delete btn.dataset.saveTag;
  }
  const desc = el('region-mode-desc');
  if (desc) desc.innerHTML = RAID_MODE_INFO[next].desc;
  const diffWrap = el('difficulty-wrap'), diffLock = el('difficulty-lock-note'), diffSel = qs('#difficulty-select');
  const locked = next === 'pretzel';
  if (diffWrap) diffWrap.hidden = locked;
  if (diffLock) diffLock.hidden = !locked;
  if (diffSel) diffSel.disabled = locked;
  for (const card of qsa('#modes-help-modal .mode-guide-item')) {
    card.classList.toggle('is-active', card.dataset.guideMode === next);
  }
  if (persist) {
    try { profileStorage.setItem('raid:mode', next); } catch (e) {}
    if (next === 'sprint') setStoryEvent('mode_sprint');
    else if (next === 'pretzel') setStoryEvent('mode_pretzel');
  }
  updateSimulatorNoteUi();
}

export let RAID_REGION = 'earth'; // Preference / preview for the NEXT run.
export let RUN_REGION = null; // Pinned location; v1 uses it only for appearance.
export const RAID_ELEMENTS = ['fire', 'air', 'earth', 'water'];
export const ELEMENTAL_RULES = 'elements-v1';
// Null means a released v1 run: Continue must NEVER enable new combat in it.
// Gameplay metadata lives beside state in v2, separate from all six old RNGs.
export let ELEMENTAL_COMBAT = null;
export const RETUNE_RULES = 'elements-retune-v1';
export const AFFINITY_RULES = 'elements-affinity-v1';
export let RETUNE_DRAFT = null; // unpaid UI only; never part of a checkpoint
export function hasRetuneRules() { return [RETUNE_RULES, AFFINITY_RULES].includes(ELEMENTAL_COMBAT?.rules); }
export function activeSkillDefinitions(retuning = hasRetuneRules()) { return retuning ? [...ALL_SKILLS, RETUNE_SKILL] : ALL_SKILLS; }
export function runSaveVersion() { return ELEMENTAL_COMBAT?.rules === AFFINITY_RULES ? 4 : hasRetuneRules() ? 3 : ELEMENTAL_COMBAT ? 2 : 1; }
// A run owns this frozen snapshot. Neither current meta progression nor the
// preparation for another raid may alter its level, drops or damage.
export function runPilotAffinity() { return ELEMENTAL_COMBAT?.rules === AFFINITY_RULES ? ELEMENTAL_COMBAT.affinity : null; }
export function affinityCounterElement(element) { return RAID_ELEMENTS[(RAID_ELEMENTS.indexOf(element) + 3) % 4]; }
export function preparedPilotAffinity(classId) {
  const level = Math.max(1, Math.min(10, classLevelOf(classId)));
  const choice = pickerOpen && !classEditor && !UPDATES_OPEN && !HISTORY_OPEN ? pickerAffinities.get(classId) : null;
  return Object.freeze({ element: level >= 2 && RAID_ELEMENTS.includes(choice) ? choice : null, level });
}
export function pilotAffinityDescription(affinity = runPilotAffinity()) {
  if (!affinity) return tx('Прежние правила: склонности нет; сохранённый рейд не меняется.', 'affinityOldRules');
  if (!affinity.element) return tx('Без склонности: по 25% каждой стихии, без бонуса и штрафа урона. Только этот рейд.', 'affinityNone');
  const own = RAID_REGIONS[affinity.element].element, counter = RAID_REGIONS[affinityCounterElement(affinity.element)].element;
  const dmg = affinity.level >= 3
    ? tx('Урон плитками: {own} +5%, {counter} −5%.', 'affinityDmgActive', { own, counter })
    : tx('Урон без изменений; бонус и штраф открываются с уровня меха 3.', 'affinityDmgLocked');
  return tx('{own}: 30%; {counter}: 20%; остальные по 25%. {dmg} Только этот рейд; следующий выбор заново.', 'affinityDesc', { own, counter, dmg });
}
export function pilotWeaponMultiplier(element) {
  const affinity = runPilotAffinity();
  if (!affinity?.element || affinity.level < 3) return 1;
  return element === affinity.element ? 1.05 : element === affinityCounterElement(affinity.element) ? .95 : 1;
}
export function rollWeaponElement() {
  const roll = elementRandom(), affinity = runPilotAffinity();
  if (!affinity?.element) return RAID_ELEMENTS[Math.floor(roll * 4)];
  const bucket = Math.floor(roll * 100), counter = affinityCounterElement(affinity.element);
  let ceiling = 0;
  for (const element of RAID_ELEMENTS) {
    ceiling += element === affinity.element ? 30 : element === counter ? 20 : 25;
    if (bucket < ceiling) return element;
  }
  return RAID_ELEMENTS[3];
}
export function raidPortraitKey(skull) {
  // New runs show the assigned combat element, not an independent art roll.
  // Ordinary spawns are local and share ONE common skin; legacy runs stay local.
  const region = ELEMENTAL_COMBAT && RAID_ELEMENTS.includes(skull.element) ? skull.element : RUN_REGION || RAID_REGION;
  const family = RAID_PORTRAITS[region];
  if (skull.boss) return family[3];
  if (!skull.special) return family[0];
  const key = `${region}_special_${String(skull.type).padStart(2, '0')}`;
  if (RAID_MONSTER_ART[key]) return key;
  // Defensive fallback for missing/corrupt assets, not a normal catalogue
  // path: all 31 inherited special types now have their own four palettes.
  // Exact coverage is in RAID_MONSTER_CATALOG and raid_monsters.json.
  return family[1 + Math.abs(skull.type || 0) % 2];
}
export function raidPortrait(skull) { return RAID_MONSTER_ART[raidPortraitKey(skull)] || SKULL_ART[skull.art] || ''; }
export function applyRaidRegion(region) {
  if (!Object.hasOwn(RAID_REGIONS, region)) return false;
  RAID_REGION = region;
  // Preparation may preview a different NEXT location. Never repaint the
  // shell of an existing run (including a paused run or its death screen).
  const current = S && RUN_REGION ? RUN_REGION : region;
  if (document.documentElement && document.documentElement.dataset.raidRegion !== current) document.documentElement.dataset.raidRegion = current;
  const picker = document.getElementById('class-picker');
  if (picker) picker.dataset.raidRegion = region;
  const regionScreen = document.getElementById('raid-region-screen');
  if (regionScreen) regionScreen.dataset.selectedRegion = region;
  const launchLabel = document.getElementById('region-launch-label');
  if (launchLabel) launchLabel.textContent = tx('В бой · {short}', 'launchPrefix', { short: RAID_REGIONS[region].short });
  for (const node of document.querySelectorAll('[data-raid-region-title], [data-raid-region-caption]')) {
    const data = RAID_REGIONS[node.closest('#class-picker') ? region : current];
    node.textContent = node.hasAttribute('data-raid-region-title') ? data.title : data.index + ' / ' + data.short;
  }
  for (const button of document.querySelectorAll('button[data-raid-region]')) button.setAttribute('aria-pressed', String(button.dataset.raidRegion === region));
  updateRegionLoreUi(region);
  return true;
}
export function loadRaidAppearance() {
  let region = 'earth';
  try { const saved = profileStorage.getItem('raid:appearance'); if (Object.hasOwn(RAID_REGIONS, saved)) region = saved; } catch (ignored) { /* UI remains available without persistence. */ }
  applyRaidRegion(region);
}
export function saveRaidAppearance() {
  // An older checkpoint has no region of its own. Preserve its first-read
  // fallback across a preview + page close until a successful pinned save.
  if (LEGACY_RUN_REGION) return;
  try { profileStorage.setItem('raid:appearance', RAID_REGION); } catch (ignored) { /* profileStorage already shows the identity warning. */ }
}
export function initRaidAppearance() {
  loadRaidAppearance();
  for (const button of document.querySelectorAll('button[data-raid-region]')) button.addEventListener('click', () => {
    // Hidden/stale controls cannot change even the next-run preference.
    if (!pickerOpen || NEW_RUN_REQUEST || !button.closest('#class-picker') || el('raid-region-screen')?.hidden) return;
    if (!applyRaidRegion(button.dataset.raidRegion)) return;
    saveRaidAppearance();
  });
  el('region-back-button')?.addEventListener('click', () => {
    if (!pickerOpen || NEW_RUN_REQUEST) return;
    set_PREPARED_MECH_ID(null);
    el('raid-region-screen').hidden = true;
    el('class-picker-main').hidden = false;
    el('picker-card').classList.remove('region-screen-open');
    el('class-picker').classList.remove('region-mode-open');
    document.querySelector('.picker-card-btn')?.focus();
  });
  el('region-emblem-launch')?.addEventListener('click', () => {
    if (!pickerOpen || NEW_RUN_REQUEST || !PREPARED_MECH_ID) return;
    requestNewGame(PREPARED_MECH_ID);
  });
}
export function mechEmblem(native) {
  const color = ['#76e2c0', '#92c9ec', '#c7a0dc', '#e4bc6c', '#e98c71'][native % 5];
  return `<svg class="mech-emblem" viewBox="0 0 96 112" aria-hidden="true"><circle cx="48" cy="53" r="40" fill="#0c2024" stroke="#8c794f" stroke-width=".6"/><circle cx="48" cy="53" r="33" fill="none" stroke="${color}" stroke-opacity=".22" stroke-dasharray="2 5"/><path d="M29 15 38 10h20l9 5-2 24-17 9-17-9Z" fill="#758d87" stroke="#101e20" stroke-width="3"/><path d="m33 20 15 4 15-4-3 10-12 7-12-7Z" fill="#183133"/><path d="m37 24 11 2 11-2-2 4-9 4-9-4Z" fill="${color}"/><path d="m32 40-13 5-8 20 15 6 8-10 14 8 14-8 8 10 15-6-8-20-13-5-16 9Z" fill="#495f5a" stroke="#101e20" stroke-width="3"/><path d="m34 47 14 9 14-9 3 25-17 11-17-11Z" fill="#a29c78" stroke="#172726" stroke-width="2"/><path d="m48 55 8 8-8 9-8-9Z" fill="${color}"/><path d="M20 50 14 63l11 2 6-10M76 50l6 13-11 2-6-10" fill="#9a936f"/><path d="m31 76 14 8-3 16-16 3 1-17Zm34 0-14 8 3 16 16 3-1-17Z" fill="#4a625c" stroke="#101e20" stroke-width="3"/><path d="m29 90 11 1-2 7-10 1m39-9-11 1 2 7 10 1" stroke="#b3aa81" stroke-width="2"/><path d="M48 4v5m0 94v5M3 53h5m80 0h5" stroke="${color}" stroke-width="1.5"/></svg>`;
}

// Рядовой череп — одна внешность; спец-черепы — другие (свои арты); босс — boss_lich
export const REGULAR_SKULL_KEY = 'e1_ghost';
export const SPECIAL_SKULL_KEYS = ['e2_cult', 'e3_beholder', 'e4_plasma', 'e5_shadow'];
export const BOSS_KEY = 'boss_lich';


// Cross-module state setters
export function set_classLevels(v) { classLevels = v; return classLevels; }
export function inc_classLevels() { return classLevels++; }
export function set_selectedClassId(v) { selectedClassId = v; return selectedClassId; }
export function inc_selectedClassId() { return selectedClassId++; }
export function set_classConfigs(v) { classConfigs = v; return classConfigs; }
export function inc_classConfigs() { return classConfigs++; }
export function set_RUN_REGION(v) { RUN_REGION = v; return RUN_REGION; }
export function inc_RUN_REGION() { return RUN_REGION++; }
export function set_ELEMENTAL_COMBAT(v) { ELEMENTAL_COMBAT = v; return ELEMENTAL_COMBAT; }
export function inc_ELEMENTAL_COMBAT() { return ELEMENTAL_COMBAT++; }
export function set_RETUNE_DRAFT(v) { RETUNE_DRAFT = v; return RETUNE_DRAFT; }
export function inc_RETUNE_DRAFT() { return RETUNE_DRAFT++; }
