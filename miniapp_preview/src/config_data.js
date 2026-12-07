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
  32: { name: 'Лич',          feats: ['Убьёшь Лича цепочкой мечей — он не умрёт, а спрячет душу в золотой филактерий', 'В следующем ходу собери цепочку из 3+ монет, обязательно захватив филактерий — иначе он воскреснет', 'Секрет: если Лича добьёт яд в конце хода, он погибает сразу с полной наградой — без филактерия. Статы: ×2 ⚔ / ×2 🛡 / ×4 ❤️'] },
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
  const activeClassConfig = runClassConfig();
  const perkIds = activeClassConfig.perks.filter(Boolean);
  const flawIds = activeClassConfig.flaws.filter(Boolean);
  const statsInfoTap = tx('Нажми, чтобы узнать подробности', 'statsInfoTap');
  const traitChip = (kind, ids, label, styleClass, catalog) => {
    const names = ids.map(id => catalog[id]?.name).filter(Boolean);
    if (!names.length) return `<span class="stats-trait-chip ${styleClass} is-static"><b>${esc(label)}</b> ${esc(tx('нет', 'none'))}</span>`;
    const nameText = names.join(', ');
    const ariaLabel = `${label.replace(/[:：]$/, '')}: ${nameText}. ${statsInfoTap}`;
    return `<button type="button" class="stats-trait-chip ${styleClass}" data-stats-info="traits" data-stats-trait-kind="${kind}" data-stats-trait-ids="${esc(ids.join(','))}" aria-haspopup="dialog" aria-controls="stats-info-modal" aria-label="${esc(ariaLabel)}"><b>${esc(label)}</b> ${esc(nameText)} <span class="stats-info-glyph" aria-hidden="true">ⓘ</span></button>`;
  };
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
    const glowTier = equipmentGlowTier(it);
    return `<article class="gear-card" data-slot="${esc(it.slot)}" data-gear-glow="${glowTier}">`
      + `<div class="gear-icon" data-gear-glow="${glowTier}">${raidItemIcon(it.slot, it)}</div>`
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
    + `<span class="pilot-hat-host stats-pilot-avatar-wrap" data-pilot-class="${esc(race)}" data-santa-hat="0"><img class="stats-pilot-img" src="${pilotArtPath(race)}" alt="" draggable="false"></span>`
    + `<div class="stats-pilot-info">`
    + `<div class="stats-pilot-row"><span class="stats-pilot-label">${esc(tx('Пилот', 'statsPilotLabel'))}</span><b>${esc(pilot.name)}</b></div>`
    + `<button type="button" class="stats-pilot-trigger stats-info-trigger" data-stats-info="pilot" data-stats-pilot-id="${esc(race)}" aria-haspopup="dialog" aria-controls="stats-info-modal"><span class="stats-pilot-desc">${esc(pilot.desc)}</span><span class="stats-info-glyph" aria-hidden="true">ⓘ</span></button>`
    + `<div class="stats-traits">`
    + traitChip('perks', perkIds, tx('Пассивы меха:', 'statsPerksLabel'), 'is-perk', CLASS_TRAITS.perks)
    + traitChip('flaws', flawIds, tx('Изъяны меха:', 'statsFlawsLabel'), 'is-flaw', CLASS_TRAITS.flaws)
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
  weapon: ['Стальной клинок', 'Кривая сабля', 'Тяжёлая булава', 'Колючий молот', 'Топор палача', 'Клинок стражи'],
  helmet: ['Мятый шлем', 'Кожаный капюшон', 'Рогатый венец', 'Шлем рыцаря', 'Каска рудокопа'],
  armour: ['Стёганый жилет', 'Кольчуга', 'Чешуйчатый панцирь', 'Кираса стража', 'Мантия мага'],
  shield: ['Щепка', 'Круглый щит', 'Башенный щит', 'Щит-башня', 'Рунический барьер'],
  accessory: ['Медное кольцо', 'Амулет удачи', 'Кулон охотника', 'Печать жреца', 'Талисман героя'],
};
// Stable suffix indexes preserve old saves/localized names; these sequences
// define the new, deterministic light-to-heavy path through each catalogue.
export const ITEM_PROGRESSION = Object.freeze({
  weapon: [5, 0, 1, 2, 4, 3], // guard blade → steel blade → saber → mace → axe → hammer
  helmet: [1, 4, 0, 3, 2],   // leather hood → miner cap → dented helm → knight helm → horned helm
  armour: [4, 0, 1, 2, 3],  // mage robe → padded vest → chainmail → scale mail → warden cuirass
  shield: [0, 1, 2, 3, 4],
  accessory: [0, 1, 2, 3, 4],
});
export function equipmentGlowTier(item) {
  if (!item?.slot) return 1;
  const names = ITEM_NAMES[item.slot] || [];
  const order = ITEM_PROGRESSION[item.slot] || names.map((_, index) => index);
  const suffix = Number.isInteger(item.suffixIndex) && item.suffixIndex >= 0
    ? item.suffixIndex % Math.max(1, names.length) : order[0] || 0;
  const stage = Math.max(0, order.indexOf(suffix));
  const maxTier = Math.min(6, Math.max(1, order.length));
  const typeTier = order.length > 1 ? 1 + Math.round(stage * (maxTier - 1) / (order.length - 1)) : 1;
  const prefix = Number.isFinite(item.displayPrefix) ? Math.max(0, item.displayPrefix) : 0;
  const prefixTier = Math.min(6, 1 + Math.floor(prefix / 30));
  const modifierScore = ITEM_KEYS.reduce((sum, key) => {
    const value = Math.max(0, Number(item.mods?.[key]) || 0);
    const step = Math.max(ITEM_STAT[key]?.unit || 1, itemStep(key) || 0);
    return sum + value / step;
  }, 0);
  const modifierTier = Math.min(6, 1 + Math.floor(modifierScore / 5));
  return Math.max(typeTier, prefixTier, modifierTier);
}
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
    appearance: slot.appearance[0], prefixAnchor: -1, displayPrefix: -1, suffixIndex: ITEM_PROGRESSION[slot.id]?.[0] ?? 0,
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
  // Keep the historical RNG draw count so the type progression does not shift
  // unrelated seeded combat/shop rolls. The old random choice no longer decides
  // equipment archetype: upgrades advance one step and stop at the final tier.
  randInt(0, suffixCount - 1, 2);
  const names = ITEM_NAMES[slotId];
  const progression = ITEM_PROGRESSION[slotId] || names.map((_, index) => index);
  const savedSuffix = Number.isInteger(old?.suffixIndex) && old.suffixIndex >= 0
    ? old.suffixIndex % Math.max(1, names.length) : progression[0] || 0;
  const currentRank = Math.max(0, progression.indexOf(savedSuffix));
  const nextRank = previous < 0 ? currentRank : Math.min(progression.length - 1, currentRank + 1);
  const suffixIndex = progression[nextRank] ?? progression[0] ?? 0;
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

// Level-up attributes get their own pictograms in the same metal-and-glass
// frame as skills. These are presentation-only; STATS remains the authority
// for names, effects, RNG, draft identity and saved choices.
export const RAID_STAT_ICONS = {
  strength: {
    p: 'crimson',
    art: u => `
      <path d="M35 57 L35 39 C35 35 40 34 43 37 L43 30 C43 26 49 26 50 30 L50 27 C50 23 57 23 58 28 L58 30 C59 26 66 27 66 32 L66 35 C69 33 75 35 74 40 L72 52 C71 60 65 64 57 64 H45 C39 64 35 61 35 57Z" fill="url(#${u}eg)" stroke="#321307" stroke-width="2.3" stroke-linejoin="round"/>
      <path d="M43 41 H68 M43 49 H65 M50 29 V39 M58 29 V39 M66 33 V39" fill="none" stroke="#6f300b" stroke-width="2" stroke-linecap="round"/>
      <path d="M29 29 L25 25 M82 28 L87 24 M56 19 V15" stroke="#ffe6a0" stroke-width="2.5" stroke-linecap="round"/>
      ${raidSkillGlint(78, 23, 4.5)}
    `,
  },
  dexterity: {
    p: 'amethyst',
    art: u => `
      <circle cx="53" cy="43" r="22" fill="#261746" stroke="url(#${u}eg)" stroke-width="2.5"/>
      <circle cx="53" cy="43" r="15.5" fill="#8d409d" stroke="#f3d7ff" stroke-width="1.7"/>
      <circle cx="53" cy="43" r="9" fill="#3e1d65" stroke="#f3d7ff" stroke-width="1.5"/>
      <circle cx="53" cy="43" r="3.3" fill="#fff5d1"/>
      <path d="M50 46 L78 18" stroke="#1a1525" stroke-width="5" stroke-linecap="round"/>
      <path d="M50 46 L78 18" stroke="url(#${u}sv)" stroke-width="2.7" stroke-linecap="round"/>
      <path d="M72 24 L73 16 L81 15 L80 23Z" fill="#d8c8ff" stroke="#3c2854" stroke-width="1.4"/>
      ${raidSkillGlint(78, 30, 4)}
    `,
  },
  vitality: {
    p: 'blade',
    art: u => `
      <path d="M56 64 C49 58 31 47 31 34 C31 24 43 20 50 26 L56 32 L62 26 C69 20 81 24 81 34 C81 47 63 58 56 64Z" fill="#c8323e" stroke="url(#${u}eg)" stroke-width="2.6" stroke-linejoin="round"/>
      <path d="M37 35 C39 28 45 28 49 31" fill="none" stroke="#ffd6c5" stroke-width="2.3" stroke-linecap="round"/>
      <path d="M32 44 H44 L49 37 L54 51 L60 40 L64 44 H80" fill="none" stroke="#fff1d0" stroke-width="2.7" stroke-linecap="round" stroke-linejoin="round"/>
      ${raidSkillGlint(75, 24, 4)}
    `,
  },
  luck: {
    p: 'emerald',
    art: u => `
      <path d="M55 43 C43 44 37 36 40 29 C43 22 51 24 56 31 C60 23 69 22 72 29 C76 36 69 42 60 43 C69 45 73 53 68 58 C64 63 57 58 56 52 C54 59 47 63 42 58 C37 53 42 45 52 43Z" fill="#4bd77e" stroke="url(#${u}eg)" stroke-width="2.3" stroke-linejoin="round"/>
      <path d="M56 40 C55 50 56 58 64 65" fill="none" stroke="#c9ffd2" stroke-width="2.4" stroke-linecap="round"/>
      <path d="M45 31 Q48 28 51 32 M64 29 Q67 27 69 31" fill="none" stroke="#e2ffe4" stroke-width="1.7" stroke-linecap="round"/>
      ${raidSkillGlint(78, 28, 4.6, '#fff5b9')}
    `,
  },
  charisma: {
    p: 'prism',
    art: u => `
      <path d="M56 19 L72 36 L56 59 L40 36Z" fill="#6de0db" stroke="url(#${u}eg)" stroke-width="2.2" stroke-linejoin="round"/>
      <path d="M40 36 H72 M48 36 L56 19 L64 36 L56 59Z" fill="none" stroke="#e5fffb" stroke-width="1.5"/>
      <path d="M31 26 L35 30 L31 34 L27 30Z" fill="#ffcb61" stroke="#ffe5a8" stroke-width="1"/>
      <path d="M81 26 L85 30 L81 34 L77 30Z" fill="#ff8090" stroke="#ffe0d7" stroke-width="1"/>
      <path d="M31 50 L35 54 L31 58 L27 54Z" fill="#a1dbff" stroke="#e7f9ff" stroke-width="1"/>
      <path d="M81 50 L85 54 L81 58 L77 54Z" fill="#c9a1ff" stroke="#f5e3ff" stroke-width="1"/>
      ${raidSkillGlint(56, 35, 4.5)}
    `,
  },
  health: {
    p: 'crimson',
    art: u => `
      <path d="M45 29 V24 Q45 20 49 20 H63 Q67 20 67 24 V29" fill="none" stroke="url(#${u}eg)" stroke-width="3.5" stroke-linecap="round"/>
      <rect x="32" y="29" width="48" height="32" rx="6" fill="#a82b36" stroke="url(#${u}eg)" stroke-width="2.6"/>
      <path d="M34 37 H78 M34 53 H78" stroke="#ef8180" stroke-width="1.3" opacity=".7"/>
      <path d="M52 34 H60 V41 H67 V49 H60 V56 H52 V49 H45 V41 H52Z" fill="#fff2df" stroke="#6b111d" stroke-width="1.4" stroke-linejoin="round"/>
      ${raidSkillGlint(76, 27, 4.2)}
    `,
  },
  damage: {
    p: 'blade',
    art: u => `
      <path d="M38 57 L67 25 L79 20 L75 32 L44 62Z" fill="url(#${u}sv)" stroke="#251817" stroke-width="2" stroke-linejoin="round"/>
      <path d="M42 55 L73 25" stroke="#f8ffff" stroke-width="1.6" stroke-linecap="round"/>
      <path d="M33 49 L49 64 M39 57 L31 65" fill="none" stroke="url(#${u}eg)" stroke-width="4" stroke-linecap="round"/>
      <path d="M31 29 L26 34 M35 22 L30 26 M78 49 L84 44" stroke="#ffc791" stroke-width="2.4" stroke-linecap="round"/>
      ${raidSkillGlint(75, 20, 5)}
    `,
  },
  defense: {
    p: 'steel',
    art: u => `
      <path d="M56 19 L77 27 V42 C77 54 68 62 56 67 C44 62 35 54 35 42 V27Z" fill="url(#${u}sv)" stroke="url(#${u}eg)" stroke-width="2.8" stroke-linejoin="round"/>
      <path d="M56 24 L72 30 V42 C72 51 65 57 56 61 C47 57 40 51 40 42 V30Z" fill="#24698a" stroke="#d6f5ff" stroke-width="1.3"/>
      <path d="M56 29 V56 M45 39 L56 33 L67 39" fill="none" stroke="#d6f8ff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
      <circle cx="56" cy="43" r="3.3" fill="url(#${u}eg)" stroke="#19364b" stroke-width="1"/>
      ${raidSkillGlint(74, 28, 4)}
    `,
  },
};

export let raidSkillIconUid = 0;

export function raidModuleIcon(id) {
  return raidMedallionIcon(RAID_SKILL_ICONS[id] || RAID_SKILL_ICONS.enchant, id, 'skill');
}

export function raidStatIcon(id) {
  // If a future stat has no artwork yet, keep its existing text chip instead
  // of showing another stat's picture.
  return Object.hasOwn(RAID_STAT_ICONS, id) ? raidMedallionIcon(RAID_STAT_ICONS[id], id, 'stat') : '';
}

function raidMedallionIcon(spec, id, kind) {
  const pal = RAID_SKILL_PALETTES[spec.p] || RAID_SKILL_PALETTES.gold;
  const u = 'rs' + (++raidSkillIconUid) + '_';
  const art = spec.art(u);
  const shadow = art.replace(/fill="(?!none")[^"]*"/g, 'fill="#040709"').replace(/stroke="(?!none")[^"]*"/g, 'stroke="#040709"');
  return `<svg class="module-glyph${kind === 'stat' ? ' stat-glyph' : ''}" data-${kind}-art="${id}" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 112 84" aria-hidden="true">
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
  { id: 'techno-rusted-blade-v2', src: 'miniapp_preview/assets/raid_weapon_0.webp' },
  { id: 'techno-sabre-v2', src: 'miniapp_preview/assets/raid_weapon_1.webp' },
  { id: 'techno-mace-v2', src: 'miniapp_preview/assets/raid_weapon_2.webp' },
  { id: 'techno-hammer-v2', src: 'miniapp_preview/assets/raid_weapon_3.webp' },
  { id: 'techno-axe-v2', src: 'miniapp_preview/assets/raid_weapon_4.webp' },
  { id: 'techno-guard-blade-v2', src: 'miniapp_preview/assets/raid_weapon_5.webp' },
];
// The board's arrow is a weapon with reach, not a flat glyph. It keeps the
// worn blade's painted-metal treatment and elemental tone, but shows its own
// flying silhouette. One model: an arrow tile has no rolled name or finish.
export const RAID_ARROW_ART = {
  id: 'techno-arrow-v2', src: 'miniapp_preview/assets/raid_weapon_arrow_0.webp',
};
export const RAID_SHIELD_ART = [
  { id: 'plank-splinter', src: 'miniapp_preview/assets/raid_shield_0.webp' },
  { id: 'steel-buckler', src: 'miniapp_preview/assets/raid_shield_1.webp' },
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
export function raidArrowVisual() {
  const art = RAID_ARROW_ART, src = raidWeaponSrc(art);
  // No metal finish: an arrow tile carries no appearance roll of its own.
  // Its element is painted by --weapon-tone, exactly like the worn blade.
  return { src, id: art.id, key: art.id, style: '--weapon-mask:url(' + src + ')' };
}
export function raidArrowTexture(className) {
  const art = raidArrowVisual();
  if (className === 'weapon-glint') {
    return `<span class="weapon-glint" data-weapon-art="${art.id}" data-weapon-key="${art.key}" style="${art.style}" aria-hidden="true"></span>`;
  }
  return `<img class="${className} weapon-texture" data-weapon-art="${art.id}" data-weapon-key="${art.key}" src="${art.src}" alt="" aria-hidden="true" draggable="false" decoding="async">`;
}
export function syncRaidArrowTexture(node) {
  if (!node) return;
  const art = raidArrowVisual();
  if (node.dataset.weaponKey === art.key && node.getAttribute('src') === art.src) return;
  if (node.tagName === 'IMG' && node.getAttribute('src') !== art.src) node.setAttribute('src', art.src);
  node.dataset.weaponArt = art.id; node.dataset.weaponKey = art.key;
  node.setAttribute('style', art.style);
}
export const RAID_EQUIPMENT_ART = Object.freeze({
  helmet: [0, 1, 2, 3, 4].map(index => `miniapp_preview/assets/equipment/helmet_${index}.webp`),
  armour: [0, 1, 2, 3, 4].map(index => `miniapp_preview/assets/equipment/armour_${index}.webp`),
  accessory: [0, 1, 2, 3, 4].map(index => `miniapp_preview/assets/equipment/accessory_${index}.webp`),
});
export function raidItemIcon(slot, item) {
  if (slot === 'weapon') return raidWeaponTexture('equipment-glyph', item);
  if (slot === 'shield') return raidShieldTexture('equipment-glyph', item);
  const variants = RAID_EQUIPMENT_ART[slot];
  if (variants) {
    const suffixIndex = Number.isInteger(item?.suffixIndex) && item.suffixIndex >= 0 ? item.suffixIndex : 0;
    const art = variants[suffixIndex % variants.length];
    return `<img class="equipment-glyph equipment-art" src="${art}" alt="" aria-hidden="true" draggable="false" decoding="async">`;
  }
  return raidShieldTexture('equipment-glyph', item);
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
    const hasLive = !!(S && !S.over && !S.beerChallenge && normalizeRunMode(S.mode) === m);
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
export function applyRaidRegion(region, { keepPreference = false } = {}) {
  if (!Object.hasOwn(RAID_REGIONS, region)) return false;
  // Daily / Beer contracts pin their own board theme. That is a run-scoped
  // choice (RUN_REGION), never the persistent next-run preference: the
  // Garage must keep showing the player's selected region.
  if (!keepPreference) RAID_REGION = region;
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
