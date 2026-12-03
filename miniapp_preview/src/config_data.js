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
  { id: 'techno-guard-blade-v2', src: 'data:image/webp;base64,UklGRrolAABXRUJQVlA4WAoAAAAQAAAAPwEAPwEAQUxQSH8MAAAR8If836yn2bb9fuw7axGJIomdU6KUNHSMU8doB4q1s52r0p7z3JnK2fGcPJkk2gHxnOfzTMnZIeeoKFHO+Tw1mI4OGIIGSw0GMShHwlrsO78frOPIGvZ/8v3vjAiKkmzLbZvH28bRBfhgZ8VGfgDB9/q//wPswYxfMgxdh6NVjzYBl6L2dbv1AWLIEpFtufuPp1X/bUDbvumyrw2rSqJfZkYszVrRn6p652S4hRivFC/ur3e8qtMvMoOVmOJLNk5q9n5VFam1E4OV+KKemvqGVF/2WLDexW1fHFNJG5OKSzuIwUoHs+RVddqyvwkmbIjmffqAalJP05fuepiWTNR6+/Ys1XeSt/xjzIxS19zYX5hU0qnlIDFE53y1VphUU33NMmPU5Rt3qCRFSb2MLYCIITr32dM65bXgVd/jWgPQYEt803aVVItfqfbGADFEbc9OZN0SvP+4Ax9siVZM65bo6RfweY9hanv+ZEO3VG9HCzNA3W0lu6o+HVtK6DBZd1wTV44k+mzWQ2ez5dtU692SvcFzCRuWaPXhhm7Z5akV2OCImtef0kS07Eh0Q2wYmzk6flVhM1UnBxeQwWaXN/1TE1+eJOlqaE4YLdN9ow2bVej9bBYyIuIXxzStwrn9nWSQ2aztR6pOtUpPP8eGgdE9oD5TqffHFoaFNXTvIXVSifMjSwkXRC+NVeXT5FNsGZb55/3KNc5RbcaYDSx5/lZVX1Gq73WSBWX+mK4fVC8V+fTEvQRKjyO6YaQ6SXVDZDBhYnp8VF1Vmui2eWQwmcPSukmtnNS5I8tB2Sg2szZPqa9MnD5rMdkoovgNDZA11dfnYNKL6ZKtKiH4D7rIYmLpviC8c19kRHoc0+3DQUiqP2piQJiYvng8CE1093yygLD09ISGSOr8x3cSID1r+WdJGOJ1vcHELyQMTXVnC1ngODl8PSJMOF6SRzmGoxfRBX8MxmmPNYDoHFIJQ5z2zyEDiL3qA/H6x7lkcaNO911CESAG1WsoI914iOtcIKInH6YYjSsVhjr3BFR7imKGQ/dB9aGIbqIIDZbuPR5SXxMcN+kz4+rC+WNkAHFcQlGvH3RyhMfa8ZCGuwgOfHdAoidWUwxHvvGjkGqfA0TnPyUJRzYi4l+aarAhPzMRw3G2809NwtE/UGTg+CTTP4Lau8CCMbuleVt1KqChDrJYMNT8mqYS7oDzaBfFcHg1INGx1Whgan5Fk4COA6Lp1aCSNXBgWqdTAfkNgFg7kYQ7WxTpoYjhcErCcbqRLCB8GozXbWTRON2p53An2053taHnXMLOcBtZMGYLbfRGPDwc1pGVaLC0JiiZQANZuno8IO/9o2QZDIv3hrxO6/2zgBjSNJxEnyXGzo/IwOHdsN6Yh0d+LzTCQlTnAjPosWis3RfW77MMnT44cBd4TNN/0fN7dRLSmXjoUwnp9QyD4Y2ANNFe7EzpzjayWLBx4LxvMRhMeN1ksBA1h3YNGDimjehZl2hI+xExGdQBNFBd6Gyhc6AbDU30aC2og3CI6fqPAkohsXxEfTAOEXz1oeAIjMvcLbvUSTiH8EAtW1WQw7P/CB22tCGo4W6KwGD4a05DWgYHSy965FBU//4nB52VR8PxmFgR1OHlcLB0wW5JQxEdv4+a4Jjt/O3hsmjtGYrByJkd6iSkCAyG2rdrGs5klhmN3LZdk4AZEfFvNFHcsqH4O0HfAYlvq/Mom3waE6kLl/HA1LReU48bw+ZrmgK3lg2tdc4Bh2nVR9AxtGos2KUer5NPAZLrQp3uuLoIEMcC5rEn8WDphpB5eBVZMJChS4Y0nEPL4MCGLvpbQAe74ZiNmDr/oUnQ5woJjrUdGUFO84BOBXNgGR6Y4i0B8/76bGjgaLOmgSS6vxsSW9QFsw8RNs6EuVImqKDnA3oXE586Hc4bXWTQQIY+NaHhzANEFNaZZAHRPaEu2HdnnUmG0HhZWngQPfvD6cvW4sG07Q/0Dj+pfWcisiMT/1FdGAkm2MZvqA9ytuic62klxkNMfSqByLqYDAHi2WB0nQUERfR0TYNIneSA7Fs8nGiGEbFyIoxER1dDIqJlRwORIzcTY2I0IIsIDmd0BSjmDwchTo9ikq2ZMxDK0NWY4DnbQxloJwMLCWJnG1nCTQqMbaHyLkywpdfCEPnVOaj4htMgtIeNAUUayCaymGT+WqAsGUiyCUVhwRnxyLEvhfIKJgzN+7GIhDC1gSIDyS5b/qBpEONrKGJItPaHsppiPDATnR0UIqn55kF1wSCS4qW/dKGsgQNnzAUbnCZOQ4GjQ9S+7qg6J0Ech2NtlrjtvkGVNERSDwiiOQvX7dWGd+GSmblKvvJXE6ppoCR66MGZWb1f4f/3T2uSpBKG16FOimbkU+n518Tly9BFw85pKHs7ZuZszS9P9ZxduphmvaJJGE6HOmbkTBHdWxPtby1bbOjexEkgF87M2PIOdTXdbMqW4fZ/ahpo7cyMLM/dJyqJvli2DLX2ahJiR4P1PDMP6vpYs3L6NTJc8kJtnyYBcl/HTI1iuu9kNtSnuoYslxrtOyv/4L3+2JKlGXt8LakP9e7YraXK8MKjWnEqJ/ojyzP37eWIPj3ZeB/F6ditxMVl6MpT4qvRdItlM5PfRW7eqaLTai2xKb7N96ymUs3E4zlm6g2XjedU+g0ytui4fcmod1UkOvEpmm7mXv0dJzn/CV1PlFvWzvppta1TnfjkzP9IMEctH+j08vqdeRTlMHTr6VQq5fceROCR4Ijurk2/Fe9F/9g27ZaxiYgeGaoyiyS690qydTP+gr6t00u8br+kXpz1O7ecVl/BlA4uaYBAzd6mPu8KxOBKimJL0SN7tEr2ie5ekq1F4SnqjhGV3I/ZPEVEN79xUtPyWdJUey+CAVFEqyZdbrlXH9g0qlXuMrtE9ccteSDYZn3u3yWnOq7qfKW055Fmslg8ktS8JbdEVMolcU4kEd33VCeh8RF2Q7MLyku5eV1Df7ynixo2Q6OyWPGJTJ+ojh1T/Wl3RGwzgNRmrTRE9OAXFi99ZNXs3C4cK/9WpbyOf+ey6YdZBMrLUq/68tzxT1tiY5hhScQ8p8LH2MXrq8bU580AM2YfKz+cDrRMP85EZnROaGkyeiNFhM6wZrWX0rPL10zM+AzapVK6d/RGivHBX3Dlt9apLxI8vxjTeljLD9GvUQTOYEO/rHbQ/roxBp2N7piqdnd5azPDMzaJVBoHl3KMzngkkWoP17zRyhaaEdGTrtpFHy9vtEBThs+v+g14Irq1nXAptjRQkuRP+MGVsBRH9H0pRURFcifbtxSViujeWpmleNXiWoJJWWofLUX06JqrB9Tn1weLySJi/rulqOttJ4qfPpHbTPStVrKAeK+YiOipx8kaNnTJrrySVF9vJYOGBe+pl+L/2buBy8iaxq9K+bGX3KeaelvIgOHdTNEWyZFfPmKn31o2TI8meZXod5gYGpr86Oo5RGxyD0pXHMp5JsJ7eYwZheLMkLoip56p/4YsF/z2LtyRM4WTiRvJAOPkrZR1SvwGz+5zOm2rKemxxJgQ0UMrS17gtkwv1aY1Ux3sIIOBC/YW291W+rDSWHrgiEo9iNO1EKy21DFYRP3fzuaoyrn5kn+4xsMC7Z0LwI8Rte0pzP61+nE6VanW9YekPuWxJ2PimT/P7iuBjK34e812tmVMTr1xMUHgB+oLyGsBHojjmOnKX6wlihCwpZCvC/Ebjhp2A4A5W9T5Aq+GQcQ2yhIcfI4wgQDh/St1KL1MGQKWls3qXBFGiok3FtvEBiiWHq/lc2gx9OlxySeykY2ByskCWvu+QYqlT52QNE+qY48S44S5jDVI7ZWtKccAhW4fz+fgyrTkA02AW2to8ZCmBdaCpSsjOSOpZ4MTiqj1bzpVyEJl7m9zczb9yANg7ejsX6nLk+jubjJQ6fqb+gKXZGuRcv17hfliikDC1saGHhnRpJCFCRPRkyfUKWYM09yuO1+tZTB7B3P8s90Hjon6/HPtPThlts29jY9z5duNFNqkznmfK5XRa3DaEdOTaeEHYZ2cuK8BSPW5mhTxenINW5QwtYyoK/ocGFZXepg6UpEiyYv1jNNYroVD5EWKCajXmYfFF67pt8wE1OKzhW0nQwvIIrWYtcul+T94fSPK2kgtVqhzeZz+rQ2rJbH5Yu4jNk4PL6zDqviakWnXayWRY7dTxIRWUds2dc6Jd+qeaYBXzf5O44WfgZXGZBAru/DR/oldK2Mm3F4cnx0TMXCYpifoGvC9/u//QHgQAFZQOCAUGQAAEGMAnQEqQAFAAT5VKJBGo6KhoSQ8iUhwColpbuFxHhb+X3v0HKuhB13f0w7fhsif8a/CL9T/HP+peDvjp9EezH929wnCf2T5q/wD+y/vPpR3l8AL8Y/m3+o/tXqpPIujf3foBe3n3LiI8QD+ifur6v9439r/7P6s/AB/Pv7t/y/ZN/n//b/pvzV9kH5v/lf+9/rvgC/kv9S/4n+H/z/7MfNJ6yv2i/83uRfqv/0PziG5TEAeb+4dmfDS91PYFOzPoYeAPN+ZrSjQgPDYR8ccTjoIQkI0SeqpiRyXMADzf3DstvleqsgEz23TJEYdcM9xM+6GLs7IL/CnZn0MPAHlU1sidSd5f7c3QZMS5YJXqgTvS+jsnpd3Ry2iQlf7h2Z9DDrLJuApUwmadJV/wkuqWOEM+tICA28zw7iX3Fx+pRDDwB5v6/nGvxKknf45QjXhv3HXLwdc6PjuBtydIYlydHgDzf3DrdhhDSlGAfHM1smzXu/CvsE9IKNWTN/Se//c6nIMwPAHm/NIjRy1OJwqhsXPyMKKVzSwOlmf/BB8yYcoQ7SQw8AebgQNmQ3alBoaewsdUPeVfQNvBjvpDqkGbTlfjf3Dsz6FlJZyLrJb+orbXU0P1ug2MshIkBIbOmPBiCv8Aeb8zW+kdUBtwdniKKB2jiX0rwxmjcH6BAaFQF5vwMHOUsLzfma0iqNliFWSwhjEuVkHWu+4/tjzOinEJov/xxkbvNyZ+GfiIZBzxn6NTf7XzfDiFx/jCbxmry8dH2N8Sk5AHbU5WLIO6uJyRZ3i854znYyYcvv80EoHzorfUojQw8qByS4FVxW21rHzX/TXsw4/eAPN/cOy6v30SQwzwR5RYh0UP7GZ5HTJmykLK7wiprC4N1cTkzX4Qy8OECreKAmRGZMaMthPSyOQMwUxFHeadURKpqS4HfHCH+pk1qnewGRY4QOl8g9CavlGP9J5kuE+vSbHL1TST4sW5gAeb+vec67Nn2Ssv3o+GLqos36GHgDzf3Drgiq8PC/WaiZfYL4SdgTHV+QrGb0jeAPN/cOzPiNpOCLcwAPN/cNIAP7Si/oPi5S2iADKkqHZBydlUd2fJJT+5nVKZ8D7osRgYARVEAng2d6zf1+/PUJXrzQ3pnms5PHxsuUBmHVYbR8drfT/mo5RQmWm3gZ/6vU00VRGlKi896X716LyabA9Ab85Ey+Zi9R9/zI23gNuQZwzJk0kNhBXaYEKkNCJO0VpC3WWTryHcRpVDf+UpY8ilu1ogO7H3DzeLUc3kfiNaj0uxtfgIgOA+v6oB5+jQ1TEvvrsaZYxig8X2nEDjv5+Jmoi4aCBasfkQsOUCrV5KloOyLFxkgDBYdORTFIZ1RWbmE5E7eSOb/4aihwXs5RMN+/OiLP+AAQHRG4RoB51zwvg7+q+GZSs53i3Qww8yQBTvBH9NZ8JLMVYKpD2506BMoqM17YFnmlO7XzR9rl/S2iXp0IaxkAEaTa1YWe+AOQ8RppCYTPvcvNveB16NLm0PZqCjbhP/qyPAQ6iIi7XK9Jy4IHWlie71pAVwAJ0HftaFt7kjHuPELxjlgu/6k/SaWVlXtgu8olMGyX2SIu0luBgTmG7l9RV1YEVePROotcpQGZl+Fdm5gUxW6M2k97WyOoWFnx5bQzU76r5UFnWW4E8lc7zA7V28nc8tEGuBWvJw6aDbMBJa4qzsd4Q1EI00uILywMckW/rskHgLWGtpfEoCT867Li9DyVEOAePZS8LLddOcPtZdgcH5m9rv2MvyLeZ58yfOtg7rpzdW5dZytL81F7Mtsy7kMbo+O/cxycqTLWljIYMvYVztv3XfybeuvmTHrBBIPLuoD7jjNRGoqWt8Py+4KdAkt7YM0+25FEchDZ20CVwMuJ+U2GY44egY24dziav6UIJ0FefVMGV7FVov250GOdCH8pXIHnaZttHsfnanKJN0nt0xFTAAL9hv9rY3nxIxReMohFYDSrvyWkfVj9aukXFagqoPOFeFq3kStPMwibkAnTEOo6sN+6/tMP2o2+CchTKeLNrKFAJt3Mrmijse2CiSEBPQMgXhmetG3VC0vywST4pImukvykcHorV6Dxos9yvfe8DBpbeXtbaBVQ5F1DU9DE41gK9/VHRk2S3OfzLNiWp9zlUrsi765KNtNP3jUzIQVzhr3wphrIbJA3qUszg/rGpuJTXWXpQ3Z8oH+6e0cDHOdGObhnPploOa3AI3cPfoF+D6RzmJl+m4fJq0GoqEldb3tqGtaaBwbo0pG1U4bbExFaq/qTyflsW6JSLaBQg00OJ6CK6EzKwMRUy8qHjCGOdx6OMSIIynpsgoaUx9z/YMrMIazPK+m6/vZ+taq3anPaoXD8h3wysvxtXyXv2Vpuwe8LmhoWSLv4KNV0+mgH1x6SD5htixMsq5khe1h+4ZFiWsUWzoNPLmj7riNG9qC0yi6vxuBc7qlbxINrcrhPbT8I9YS/E2rRrW797T6HLCXF+BrWNZHVUMvK45VIwpev0V2ZcLGI4durhpaVcHuqeXlxAc79WNNN+5+HLgUcy+W/yzqf7cX+GgyjAAh/E0sJU6syaR/fzGRCbb9yS22wezyu9Xu2bQTXmPSe2T5sn5PjxQKX2y/FcE3JzPeRFnI7MGt/YIjWvQ+qtckkpEOGPAaVNDHAmL5ng12tUZrqipzwAJURt0xfKrB6AVmeKYKVSQXMz9RB4ztQf/9xGaeyT6PO5NLOVqg3oa0JnJ7AOD/p3ZkYjpiwU552pU+mnjUndTIKbqE5A/nXKhmhb4PwjnfdLw2E+SEfvCoN651mMi9rpxPrR731exJ8O+5rIZr13UfsGiTAzz61aQl/rkF5t30s40uAugHWb8pJxzJpHAOpRUVoA9aXix52N65kgjRe6JCwL/+D7wLhsEML+B6aDdDr7WFhWoeuk4XqrZWqIbpWJQa7h/y8DyVP/4XiZnY/xwWkY6+2jYe8fUyNDPosOUs+Y0xEkEyakR600RHBeQZt+/qZq+0IBht83D+GKvcsLxr4j5yDCDPdnU6owGhSDqDwQiK/O0RXi4nSKHf2wQIAQV5vBK+LoC9U4nbA7wAuSin4ptaC8944KelO91/W2XOQHKP+X54mtDbQCq/EDvcG0RY2SuJW3oGD012szKmM/ahfvChdeuY4gljlBwDM3u6+sk1FgZk23+mVK/Gztk24W8CnThaAApVqad8kAuP7aOWwrd9O5LkVnIJvK0QvF100tVUN5jS1wdEpAonS3X3SZlKIWbdRXJNg7cWtXbkohQzLaeNS/9dC/zfbKa7hMOgaZVa6a2MkAUQBKJTLzxEynNhrhNFYRzoD22bQhE98L2taPWK/kfZhGWkKNRwoZugeGWHBZQP7avc7fXL/ZYCLfd+BllLTbsx1JSP2wbpUvcuuXko4H2Q8PjHbIbyZ0nX/OkdtrZ2ozvFTqqjVtlQ0qcPbUHLDoqUxoWIivLwvhyMKfDe5+8IUuN2lavHEv9ohTg/W9Ih/I+HYVQofBKUKAg9uQs6id75QIBhbwDcpJ+7wZKj/gm6+e96ufwXYzW34lDlJqzuux+AjwIX7Sow0Xto8VHYyl8ghYxE2SGSevj+Rp9eWm7U/IRAGdTjTK8skVIGec6it671mmbO766IyXI8wKG3tQpgK2RB1T5m2+RQohaNzg6ENUzpKgWFALmPD0eMXuNcysVy7NMk2YDeFwnBT5w9vY5M3W639/Q7BCuVTuYiXIyeAwscpGfj5rLtKBqoL4oABIt5GErokW8n2lnKRkifE1hMmRgg0tPxIQdyWabq0aFFbdnwrOxzL83QEsZD88MV9ze6WwP6MCaIufOC0E1v98mFN+yVrYFmSFtu4eKERcY9FOVStIw0JO4I/hFIYdvE9ubtAKFlYOfTCvtoUKJgnmW/pkEovpTJSC67uv4aall5EuaaG+2KCEOokxDZHi8rN63SNpiqntjYfCvXkS6sFgPrNR25TqPK9vMzrV3Qofe2Bq5CANsKQeFZ5bZwIEYANREca31b4MM9jpYxhyo0pLLabhgKc6gQ2vgHKuQ7xW2QQT115LZjpbCwPKgpBhNtBp0hR8aB3DYAEI9NzqFwqGHEx1dX8aN2zdszn8MVuHVPRqwoBcuQlYKp3FZF3ADNpbTK7EBj9shu674NbglbyDIZqffrTb5qWJra4kG0BHbtP/OlzQ4Fdm1WEZgEWAX0fQNXLguAuoRwpn5RJC+rGQig3XHO1Yk4OiRkNvY8wP/kTWbcfs8sR4QM0mUz18XdOwDNEjde7pjOGvSECnHhwc/rECYG3ZSRYIVyJ26GULPnBwLJBUBNZ5o+kQurkTqng1i8a69KD3qaB+MypfflvZmKUaz4XZ2bd5G7KXTjrLMCaEYdI0gryTmzz6R/WcPkUoAJOv4yTQTWsUcjwwiLHSNujPAYersDFmwvXzsKgpz88EcPRv184D/aHKWQn/ePBTFnXkwG/28GMIGRNZ9djTgUtG6Zsyyxr8XNftR1GJp9Lp6T7WICiS1h2lLKPgdGN2VZ68imVHFaYhn9JBTRaOqoTvIgEkuX0nAa6rtXh7Qexb3EK7TNiCuqoT0k+vhS8HsmMmui3+xvFgRFhIYkey5wFZinL/Wu0xiUv2VA8Q2TEjQpfkok/QnOLPjbWj+wsu738vhCHDi4sBYj2If/kLUAB867cR3s2cm6a4MaSIQ5SEbVmUYlhX1ZqMTYlsiIs9JYDhQr30FbaXTpDOzendQUBZvYCI/ZJ2t2SEMdkKSdGcIXc4lMGp7so53fRPlk7/bhtQ5+X7w+gJDcSo0z9QuD2xPAdXdTi43KkHYt3soBFt3ojT++XY+hS51CbO43fHoxoDTcFF3libPxQQPN9HA7Owu6lt3OXHSfUTzIZtgnMxUE+umyCfKl6AYx4v5sA4ZKwdqGrqQYyUA8CaTTJ8hGRSm02YAIqOUf213c2XU2y3PZ0dne5OY/YSThJanyIrUHAaho13u+iFFNru/azLv67md/sAD2a0YUgJq5EhnIIkm9+0Y7ava24Yw4N05yrR1xgFU16dPpzz98OVuy7NIFxqo1aCoPWX65C0WFunBSzinlvDuaKt8KOvkzSHzEu4AgjXDq6M+4ZYAqJ1s0/nVgFLnXkAKlDurxt6k7uc0J4U33UBc7hJLFtmw5JP9+RvS2c5Xjdcukqi0ceNzwkl4NC9MFUjjMiklMSMO3n26RfalQ6aLhajToR+LJhn2AxE9LDb1Hul9UgeXJaovWAA1z80onQZ2aBev5pWjzKJZQb9iudroBZYIFAn3ZD/hTbYbCy+0iLuPfkP1mJuuE2bRw3M6neVVuUrgSITQN0tC//v5oPtESyEsts4s9ndK7l2VsMms04F+nCBcrUtcPsvlpFdMZg3nptnkRSgnaCQx9L8EtoGldXeMI320tvVpjsrDRm1LQ8VYpXiOhM6nNrMlAxBMOemHITV8qbAFPSqTKP8o6HZZuv+Tb3d7uo78GKGOu5vmb8jfTgEzSRzP4rhJ4XQFEMf284/jZBHKv0TQ7O8lnVaPox+WKJtVU7S8iZdAFvwatvR2vsO8sUlp2qny5BxEway90UVFpMZ1BoaNk1UugtE4KTz8j5eF/YytOW5YKc5zuNFt7e+G8afS0JhzeMADxT6dvZQ+ScoflrHkZaX93+4RmMlkhun0XaqxiKBjp+aFJADyWnFN0wARWqSYQwfqpJ/yHYBwsa09g9WTPAexECd4YwCV9WZt9WeTYxDBneM9P9Nxe6z0W0sNyN4X3hXVn0J9t7PqmV/tq1NcrxCZiPC97ZMzDciSWL3IpMA27A/EVh68iNYwuEsBuFX46BYoYRMj55scghVLAkLDh4cl1ATL5Gt4xsI18rES5NBYE1I4zSFbMpCeNYwapnppQTjTrqExzlCHBLXJjaofraUAYnWUm0jOYk/L91Yw6rxr0tECVs57FGGdluR3XjsWf4rJ5a4wyv15og6Y0AtGPmXuORAuQveL0SGhCuvw9gfGVbnlz9sxLxBk38PdG4owlWvlRDdfhz8YMDWKZ6K3LN41Gn2buaa+LNHaWwH3kJs/jOY3oP3ynzLMtEDGdbflbM4Al8QhF0zB2Xc5v/NoxEXD18mYo1rLEUcu7qGOsvi4AEEVGbvBLQ2DzyI3CKwsc58VOX5zRhHqZxVSBQWXNZ4kJvuKd/rb+FWt7mLtJSve55i5iur389dta3Cv2O8xe9FTS+XNtZJmaoTHJ8KuwtNl5Y0u5Feoi/Bt7OPBoYVEDM+EF8hMD5yf9Byf06jSrbnuiC1iuYSVbAeluDghVfunhacrWMNjWV/zPsP5CHXBHcks3jgBdT/9OzwoPzUbNSH1tZphNxEIe+YM3tB/7oyymT208iKET6WmvYjZ24kvU8bTcehOBCcliRzsnLEiAla6DMxzYPcUSHciK8wuiKNcbGD6cMItuX+DXHF0wstOYAstjkRD7VCnkbhHIXR+L4yhJxoxZvsgCIhsSuRBnJDR4M9FkVBe5IUzpWHJ5N3gMW04VOG3ka90OyGxHbZX0BCYEKaEG2RZgMlASg/26hL4cBvWRgJOGNkFeDhyXVZ7iPLVUqTSN5fn79QPSPX7ymyd6vnAUNH2zWIqoMh0npPiKp4J99YkfVTzzNiSDz521jn1HeIAlzYsK5YT8kfgKrd0/FEzZWE/EBdVwgMLJf1E/+JgVxPMs6d3Wm1BSlBrA6UB96MzNYLFcXktIgI7caoDc74mRQgwI0LScc7mUlPOxApwzNI2dXHs/5MP8B3wFJYQeSfSgY/fxugotrJBV7EOhPqVtYP3MkkSQXaZE+8aj0iowZlAqyyR26G8mQWYe4yGNlKkWfiEmiB8mu5uQ6ViAVhhcx3l0Wurev1t8Rq7lQrpw1KhxTah9PF3Tsk10OXQLox1sH95+it+Up95wpBIF8O9FN+1MG5GoMpDGjqNZ/4E3LM/OfjjBOdnaxI0nfLdukNmHCAN/iLw6/fSgtUQokdThq0AKr8ZtKAcJEOs8v/pmI2/f9k7DAE59w9fe+RRPl6Cw/hDKAeDsSX/gZX7On3RGukQG5x8imrqMsIKrN1N0M759LHuc0j6GMHnTeVKMPPzQIFLO/3tn/JAWGjfIFM/e4jPGRJyL8xGgp4mV444YfQZ1kgB6r4PLRYq25y9S8mCxnhykjUj+MNJ60j625Nth05QUSV+XBbDMjRRq0+d95mZewevHXBjubxzd04dmxv7PaPepu9AGdlpW2Cps+Ez7jGoDDmyB+cdMgZiLgGVO8UxFDohDVfcZ1lhVH0bx2o+3bVJaH1Pmja7pAoV26cgDl7QmuhbBt/ciPZjpQp0eNzw76f1iOvFgwe++dld5wBmoG3LtlSRVwJ/qoJ4QLw5STAzQoxGmj/7kOuA97GJuq37WT6xT7JJ8mSnUSj+iVKgu6uFaAWY5PVeowe+hJky0XZCk7yyRqrKJKyUQHdb98vE2a+KqpNaxaxSiwd0eTKoXKStKuBFHeMUiW2hIwFBUHyC268Cl7kDupsxPh4+VJtNflFnzpU7DTF/SSX3gwrY2uqEpuW2XBTEeAHmCZwpzeBX10/rXmNB39VB55m+RQZ7U3DHYHVOK31ABC0Ws6F0YuM2/H6eBiolNM2asZYpOX2uV9mKcsXqE8HjGxO4HDjPfPaYxqEqjdRafdGZq+pw6m5TCv6xQiwmMxI++8Zmr8lyIAgUCZFJ6lF3BlZlDugZGIhS9B53jDjnmAYIehxgAM5TasOupDVrk4VedvhLEdH9vt4LMwJ9eTvHp5thobHXbzN22HNlWuzjVv5QKKv8e5XcdkkaJ1iRDnhR2Bw4SzHC1b8lJgmrXPLyohvFvv/FkHAK+0I/KlLoifG9QBAVw4tCUr7AtsVZx42V4X4Wt+pBOfEznB1Obb1MqMPQpGHu51+/3XVA35eD1Dr7MF7cWiNqjql4wlIGk+YOfkNMLGT2l+3gLfGmz7rYB96fBWkcEq+yrZ8zWO2QIQa5XUMCbPXVQb4EixQRV+10d6zCrkB2HzN3+sG5k7mufAxKMNhiZswEfpVP1PjSnerIrgDwVa8wDxsucO3GGOs3dlSd+il9gMRxsr1ch/sf+3YGRptDbWYtblfWXmgvvS7Uy5kVa2F9zBci3/bLmF08x5U9nDUSIwHVSp3/Nn2tL76JKaprjOX14B3ERVeWIKuNyD3QmGRFBt/qqaCMHGSsXBDZ8fgmumGIhKRlx4kwkseHlZg9/DCCpHC9aqnAayVBZtn847iD1Jk+9UfNnUoR4vd/MtMy4wwAaVFbJBAJjxN3rUbuRp+zD8nUmGMVFXEExrVX1yYW2UjOFdAMCiSuWBWKFMNT9JdfObUTS2wbh/3brSSCmdbtk58C+kxJ//plFwrOz7Jomf43geKPwLRn1GFzWkfF+Ag6szSnPh2j50nYtMyu+B58FgfBr+HJvIAQ6sye+xga6LkHqnCtQa+YeatKfyL8QaWiB0TJAx1s/pB3qkZcp0luHxWTRiTOeCRd78uQFkp1jBsA2dkUy959WxDY9BFfC5/R7OQzflsGuLqsMwoatatwAAAAAAA' },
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
