// miniapp_preview/src/story_lore.js
// Narrative & lore system for RAID: Магия стали —
// AI Coordinator intro briefing, Garage Comms (contextual + random banter),
// Stasis Capsule unlock scenes, Region/Simulator/Game-Over remarks,
// and the Ship Log (Chronicle + Pilot Dossiers).
import { CLASS_BY_ID, CLASSES, RAID_REGION, classLevelOf, getSelectedClassId, isClassUnlocked, pilotArtPath } from './config_data.js';
import { isEn, tx } from './i18n.js';
import { LOCALE_EN } from './locale_en.js';
import { PROFILE_ID, PROFILE_PREFIX, TELEGRAM_PROFILE, profileStorage, telegramProfileId } from './profile_visuals.js';
import { RUN_HISTORY_KEY, S, el, qs } from './state_storage.js';

export const STORY_INTRO_KEY = 'raid:storyIntroSeen';
export const STORY_REGIONS_KEY = 'raid:storyVisitedRegions';
export const STORY_READ_KEY = 'raid:storyReadChronicle';
export const STORY_CAPSULES_KEY = 'raid:storySeenCapsules';

export let STORY_INTRO_OPEN = false;
export let STORY_CAPSULE_OPEN = false;
export let STORY_JOURNAL_OPEN = false;

let introStep = 0;
let journalTab = 'chronicle';
let pendingCapsules = [];
let lastEvent = null;
let lastBanterKey = '';
let currentComms = null;
let storyBooted = false;
const introShownForProfile = new Set();

// --- RU narrative content ---------------------------------------------------

export const STORY_RU = {
  dedName: 'Дед (Наёмник)',
  dedShort: 'Дед',
  aiName: 'ИИ-Координатор',
  introSteps: [
    { speaker: 'ded', text: 'Всё началось тогда, когда всё закончилось… Воздух, вода, земля и огонь. Просто щёлк — и старого мира нет. Остались четыре свихнувшихся элементальных плана.' },
    { speaker: 'ai', text: 'Запрос статуса. Что уцелело в секторе?' },
    { speaker: 'ded', text: 'Ничего не осталось. Только старый гараж, из которого разбежались все пилоты на своих больших шагающих роботах-мехах, да нестабильный портал в эти планы.' },
    { speaker: 'ai', text: 'Совсем-совсем ничего?' },
    { speaker: 'ded', text: 'Ну, я остался — старый наёмник на пенсии. Можешь звать Дедом или Стариком… да хоть Старым пердуном, если по-дружески. И мой древний «Авантюрист». Его даже улучшать нельзя — слишком старая железяка.' },
    { speaker: 'ai', text: 'Зачем вы сообщаете мне эти сведения?' },
    { speaker: 'ded', text: 'Так ты теперь экспериментальный ИИ-координатор этого гаража! Вытаскивай пилотов из стазис-капсул обратно. Если с ходу страшновато — на «Лёгкой» стоит симулятор-тренажёр. Правда, реальных трофеев из него не вынесешь.' },
  ],
  regionRemarks: {
    fire: 'Дед: «Пылающая кузня — чистая печка. Броня греется, кофе закипает сам, тварей видно за версту.»',
    air: 'Дед: «Небесный разлом. Сквозняк такой, что у „Авантюриста“ люк свистит — держись за поручни.»',
    earth: 'Дед: «Забытый лес. Пыль, корни и булыжники размером с гараж. Пылесосить ходовую потом не мне.»',
    water: 'Дед: «Затопленный храм. Сыро, скользко, контакты искрят. Идеальное место для гигантского робота.»',
  },
  simNote: 'Симулятор-тренажёр · учебный контур без трофеев (капсулы с мехами — от «Нормальной»)',
  dossiers: {
    adventurer: {
      callsign: 'Наёмник (Дед)',
      bio: 'Единственный пилот, который не полез за портал в день Щелчка — просто застрял в гараже с кружкой остывшего чая. Пилотирует древнего «Авантюриста»: без апгрейдов, без изъянов, на чистом упрямстве.',
      quote: '«Можешь звать Дедом, Стариком или Старым пердуном — я не обидчивый. Просто чини мне колени вовремя.»',
      dedReply: '«Да-да, запиши в личное дело: стаж бесконечный, пенсия пропала вместе со старым миром.»',
    },
    barbarian: {
      callsign: 'Штурмовик',
      bio: 'Признаёт ровно два тактических приёма: удар с разбегу и удар потяжелее. Щиты считает декоративным мусором для тех, кто не умеет бить первым.',
      quote: '«Капсула тесная, спина затекла… Где ближайшая стена? Надо вмазать.»',
      dedReply: '«Щиты ему в смету не закладывай, Координатор. Всё равно потеряет по дороге.»',
    },
    mage: {
      callsign: 'Тактик',
      bio: 'Способен просчитать траекторию боя на семь ходов вперёд и зарядить навыки из мана-зелий. Единственный минус — его мех рассыпается от резкого сквозняка.',
      quote: '«Вероятность моей эвакуации составляла 4,7%. Статистически я всё ещё сплю.»',
      dedReply: '«Мозги золотые, корпус хрустальный. Не давай на него дышать — простудится.»',
    },
    ranger: {
      callsign: 'Биохимик',
      bio: 'Предпочитает расстреливать тварей издали стрелками и возиться со склянками. Бронелисты снял добровольно — «чтобы не мешали тонкой работе».',
      quote: '«Не трогайте левый подсумок! Там культура, которая не любит резких движений.»',
      dedReply: '«В ближний его не пихай — броню он снял ещё до Щелчка, чтобы колбы не звенели.»',
    },
    rogue: {
      callsign: 'Снабженец',
      bio: 'Главный завхоз прежнего мехопарка. Вынесет золото даже из пустого кармана, но щиты у него подозрительно часто оказываются «списанными со склада».',
      quote: '«О, гараж на месте! А ящик с запчастями за третьей колонной никто не трогал?»',
      dedReply: '«Золото тащит исправно. Только щиты проверяй — часть он ещё до Щелчка на бумаге списал.»',
    },
    paladin: {
      callsign: 'Термит',
      bio: 'Хмурый специалист по зачистке аномалий. Смертные враги обходят его стороной вдвое чаще, зато обычная нечисть в панике вылезает раньше срока.',
      quote: '«Запах гари есть? Нет? Странно. Обычно после меня хотя бы пахнет.»',
      dedReply: '«Элита от него прячется, зато мелочь лезет толпой раньше графика. Работать можно.»',
    },
    priest: {
      callsign: 'Выживальщик',
      bio: 'Запасливый параноик с тремя аптечками и усиленной регенерацией. Переживёт падение метеорита, но вражескую броню ковыряет крайне неохотно.',
      quote: '«Три месяца в стазисе, а тушёнка в подсумке свежая. Я говорил, что пригодится!»',
      dedReply: '«Убить его невозможно. Правда, и чужую броню он ковыряет перочинным ножиком.»',
    },
    raider: {
      callsign: 'Бронник',
      bio: 'Перфекционист тяжёлых комбинаций: брезгует короткими связками из трёх клеток, зато на десятой клетке выжимает гарантированный максимум.',
      quote: '«Мелочиться на три шага? Не мой профиль. Либо по-крупному, либо вообще не встаю.»',
      dedReply: '«Гордый чертяка. Давай ему длинные связки — на мелочёвке просто обижается и не собирает.»',
    },
    warrior: {
      callsign: 'Проломщик',
      bio: 'Самый толстокожий боец гаража с запасом прочности. Правда, глядя на него, даже местные твари в планах на всякий случай отращивают лишнюю шкуру.',
      quote: '«Твари снаружи стали толще или мне кажется? Отлично, хоть есть за что ухватиться.»',
      dedReply: '«Стены гаража, прощайте. Зато в бою выдержит даже падение потолка.»',
    },
    assassin: {
      callsign: 'Перехватчик',
      bio: 'Вечно спешащий диверсант с ускоренным четвёртым модулем. Работает так быстро, что обычным врагам стабильно остаётся ровно единица здоровья на вредность.',
      quote: '«Долго возились. Я бы уже дважды перезарядился и трижды вылетел обратно.»',
      dedReply: '«Кнопки жмёт быстрее всех — оттого вечно оставляет твари ровно единичку HP.»',
    },
  },
  chronicle: [
    {
      id: 'c01_wake',
      num: '01',
      title: 'Пробуждение координатора',
      hint: 'Доступна с начала работы',
      body: 'После загадочного «Щелчка» привычный мир распался на четыре нестабильных элементальных плана. В уцелевшем гараже остались только отставной Наёмник («Дед»), его древний «Авантюрист» и экспериментальный ИИ-координатор, активированный по аварийному протоколу.',
      hasReplay: true,
    },
    {
      id: 'c02_simulator',
      num: '02',
      title: 'Учебный контур (Тренажёр)',
      hint: 'Откроется после первого запуска рейда или тренажёра',
      body: '«Лёгкая» сложность — это не настоящий выход за портал, а локальный симулятор-тренажёр внутри гаража. На нём удобно проверять модули и отрабатывать связки без риска, но настоящих стазис-капсул и трофеев там нет — они ждут за порталом, начиная с «Нормальной».',
    },
    {
      id: 'c03_decay',
      num: '03',
      title: 'Распад на пороге портала',
      hint: 'Откроется после первого боевого рейда (от «Нормальной»)',
      body: 'Внутри элементальных планов машины впитывают аномальную энергию: усиливается оружие, растут броня и навыки. Но при возвращении через нестабильный портал все временные усиления распадаются — мех возвращается в базовой конфигурации. Проходят только материальные трофеи.',
    },
    {
      id: 'c04_capsules',
      num: '04',
      title: 'Стазис-капсулы у особых врагов',
      hint: 'Откроется после спасения первого потерянного меха',
      body: 'Особые твари планов редкость, но именно они таскают уцелевшие стазис-капсулы с пропавшими пилотами и модули калибровки. «Авантюрист» не умеет улучшаться сам, зато исправно вытаскивает из планов чужие машины. Остальные мехи могут и спасать коллег, и расти в уровне.',
    },
    {
      id: 'c05_half_hangar',
      num: '05',
      title: 'Половина ангара в строю',
      hint: 'Откроется, когда в гараже будет 5 и более мехов',
      body: 'Дед признался: до Щелчка гараж был не просто свалкой, а базой быстрого реагирования на стыке стихий. Когда половина машин снова загудела в боксах, даже старый портал перестал искрить через раз. Похоже, система помнит прежний порядок.',
    },
    {
      id: 'c06_neurolink',
      num: '06',
      title: 'Свободный нейролинк',
      hint: 'Откроется, когда любой мех достигнет 5-го уровня',
      body: 'К пятому уровню калибровки защитная привязка меха к родному пилоту снимается. Координатор получает право пересаживать размороженных пилотов между машинами — комбинируя плюсы одного пилота с арсеналом другого меха.',
    },
    {
      id: 'c07_four_planes',
      num: '07',
      title: 'Карта четырёх планов',
      hint: 'Откроется после вылазок во все 4 плана (Кузня, Разлом, Лес, Храм)',
      body: 'Пылающая кузня, Небесный разлом, Забытый лес и Затопленный храм — четыре осколка одного мира. Датчики ИИ фиксируют странную закономерность: портал перестраивает облик врагов под стихию плана, но законы стали внутри остаются едиными.',
    },
    {
      id: 'c08_full_roster',
      num: '08',
      title: 'Полный строй… и главный вопрос',
      hint: 'Откроется, когда все 10 мехов вернутся в гараж',
      body: 'Все десять мехов и пилотов снова дома. Дед достал припрятанный термос, а терминал ИИ впервые выдал чистое диагностическое сообщение без помех: «Мехопарк восстановлен. Внешний источник события „Щелчок“ всё ещё активен за горизонтом планов». Значит, это только начало.',
    },
  ],
  contextLines: {
    first_entry: '«Авантюрист» прогрет, портал гудит. Можешь сначала крутануть тренажёр на «Лёгкой» — или сразу в бой за капсулами.',
    after_sim: 'Тренировка в симуляторе засчитана! Железо цело, чай не остыл. За настоящими капсулами пилотов лезь от «Нормальной».',
    after_capsule: 'С пополнением, Координатор! Ещё одна стазис-капсула дома — ангар уже не такой пустой.',
    after_lv5: 'Пятый уровень калибровки! Нейролинк отвязан — теперь можешь пересаживать сюда других открытых пилотов.',
    after_empty_raid: 'Временные апгрейды снова рассыпались на выходе из портала. Ничего, в следующий раз зажмём особого врага.',
    after_early_death: 'Больно, но быстро. На первых ходах не жадничай — сначала подчищай врагов и щиты, потом геройствуй.',
    after_sprint_win: 'Сто ходов Спринта позади — и мех ещё шевелится! Моё почтение, железная голова.',
    after_record: 'Новый рекорд в бортовом журнале! Портал аж уважительно мигнул.',
    mode_sprint: 'Спринт на 100 ходов: всё вдвое быстрее, навыки жирнее, а враги злятся без раскачки. Не моргай.',
    mode_pretzel: 'Крендель! Завязывай цепочки крест-накрест по диагонали — обычные линии тут очков не дают.',
    diff_nightmare: 'На «Кошмар» собрался? Ладно, страховку всё равно оформлять уже некому.',
    diff_sim: '«Лёгкий» — это наш гаражный симулятор-тренажёр. Отработать связки можно, а трофеи там бутафорские.',
    roster_half: 'Половина старого парка уже на ногах. Портал гудит ровнее, да и в ангаре стало шумнее.',
    roster_full: 'Все десять машин в сборе! Не думал, что доживу до этого, железная голова.',
  },
  dedBanter: [
    'Зови меня Дед, Старик… ну или Старый пердун, если по-дружески. Главное, на ремонт не скупись.',
    'Просил же Снабженца перед Щелчком подписать ящики. Теперь ищу гаечный ключ в коробке с «важным».',
    'Все временные апгрейды в портале сгорают, как зарплата в пятницу. Выноси трофеи — остальное пыль.',
    'В тренажёре на «Лёгкой» даже чайник не остывает. Зато и капсулы с мехами там нарисованные.',
    'Если «Авантюрист» начнёт скрипеть левым коленом — не чини. Он так ритм держит.',
    'Иногда мне кажется, что портал не нестабильный, а просто вредный.',
    'Знаешь, почему «Авантюриста» нельзя улучшить? Потому что совершенство из старой стали не трогают! Ну и разъёмов нет.',
    'Я на пенсии вообще-то. Но пенсионный фонд тоже щёлкнул вместе с четырьмя планами.',
    'Особые твари вечно таскают наши стазис-капсулы как блестящие сувениры. Отобрать — дело принципа.',
    'Не оставляй пол-поля врагов на конец хода. У меня потом кабина пахнет палёной проводкой.',
    'Хорошо быть ИИ-координатором: спина не болит, кофе не нужен, а виноват всегда рандом.',
    'Спросишь, кто вообще нажал этот «Щёлк»? Вот соберём всех пилотов — тогда и сходим спросить.',
    'Портал опять пахнет озоном и горелой картошкой. Хорошая примета — значит, выдержит ещё один заход.',
    'Если видишь Колючего врага — не бей его голой грудью, он сдачи даёт прямо мимо брони.',
    'Пылающие твари поджигают поле. Красиво, но потом сапоги от сажи оттирать неделю.',
    'Слишком умные планы хороши до первого босса. А там уже по классике — щиты, зелья и длинный меч.',
    'Между нами, Координатор: ты командуешь получше прежнего диспетчера. Тот вообще карты вверх ногами держал.',
    'Старая поговорка механиков: если деталь осталась лишней после рейда — значит, она рассыпалась в портале.',
    'У нас тут четыре плана: жарко, дует, пыльно и мокро. Зато не скучно.',
    'На «Кошмаре» я бы сам в портал не полез. Хорошо, что кнопку «В бой» жмёшь ты.',
    'Когда откроешь 5-й уровень меха — попробуй пересадить туда другого пилота. Весёлые сочетания выходят.',
    'Думаешь, я старый? Да я ещё помню времена, когда в гараже работала кофемашина.',
    'Каждая спасённая капсула — минус одна пыльная дыра в ангаре. И плюс один ворчливый пилот.',
    'Босс на поле? Тапни по нему, почитай гадости заранее. Импровизация с Личом плохо кончается.',
    'В «Кренделе» главное — не запутаться в собственных диагоналях. Я один раз так шнурки завязал.',
    'На Спринте не береги навыки на чёрный день — до сотого хода долететь надо бодро.',
  ],
  pilotBanter: {
    barbarian: [
      'Штурмовик: «Щиты придумали те, кто промахивается. Загружай меня в портал — кулаки чешутся.»',
      'Штурмовик: «Дед опять прячет мой топор. Говорит, я им ворота гаража поцарапал. Ну, чуть-чуть.»',
    ],
    mage: [
      'Тактик: «Расчёт показывает: лишнее мана-зелье эффективнее лишнего пафоса. Проверь мои слоты.»',
      'Тактик: «Да, у меня мало HP. Зато я красиво уклоняюсь… теоретически.»',
    ],
    ranger: [
      'Биохимик: «Броня тяжёлая, а стрелы лёгкие. Держим дистанцию — и никто не поцарапает мои колбы.»',
      'Биохимик: «Дед попробовал мой эликсир вместо чая. Теперь чинит „Авантюриста“ вдвое быстрее.»',
    ],
    rogue: [
      'Снабженец: «Сломанные щиты? Это не брак, это облегчённая комплектация! Зато монеты сами липнут.»',
      'Снабженец: «Если найдёшь в плане золотой ящик — тащи всё, в гараже разберёмся.»',
    ],
    paladin: [
      'Термит: «Чем раньше вылезут твари, тем раньше закончим смену. Разогревай портал.»',
      'Термит: «Смертные враги? Слышал, они берут выходной, когда видят мой бортовой номер.»',
    ],
    priest: [
      'Выживальщик: «Проверил аптечку, запасную аптечку и аптечку для аптечки. Можем выходить.»',
      'Выживальщик: «Чужая броня — дело наживное. Главное — самому не развалиться.»',
    ],
    raider: [
      'Бронник: «Три клетки? Не смеши. Собери мне десятку — вот тогда посмотришь, как надо.»',
      'Бронник: «Короткие цепочки портят карму и статистику. Даёшь размах!»',
    ],
    warrior: [
      'Проломщик: «Пусть враги будут толще. Дольше звенят, когда по ним бьёшь.»',
      'Проломщик: «Дед сказал не облокачиваться на портал. Портал подвинулся сам, я не виноват.»',
    ],
    assassin: [
      'Перехватчик: «Четвёртый навык уже остыл, пока ты читал это сообщение. Полетели!»',
      'Перехватчик: «Эта лишняя единица HP у врагов — личное оскорбление. Зато держит в тонусе.»',
    ],
  },
  gameoverRemarks: {
    sim: 'Дед: «Тренажёр выключен, симуляция засчитана. Теперь можно и в настоящий портал — за капсулами и рекордами.»',
    sprintWin: 'Дед: «Сто ходов Спринта — и ты ещё на ногах! Старый гараж аплодирует стоя, железная голова.»',
    withUnlock: 'Дед: «Временные модули сгорели в портале, но стазис-капсулу мы вынесли! В гараже ждёт пополнение.»',
    withUpgrade: 'Дед: «Хороший заход! Апгрейды рейда осыпались, зато трофей пошёл прямо в калибровку меха.»',
    early: 'Дед: «Быстро тебя развернули. Ничего — железо цело, собирай щиты раньше и лезь обратно.»',
    pretzel: 'Дед: «Неплохой узел завязал! В Кренделе главное — крутить перекрёстки и не завязать себя самого.»',
    deep: 'Дед: «Достойный пробег! Портал аж перегрелся, пока тебя обратно вытаскивал.»',
    empty: 'Дед: «Эх, все временные усиления рассыпались на пороге портала. Ничего — особые твари от нас не уйдут.»',
  },
};

function L() {
  return isEn() && LOCALE_EN.STORY ? LOCALE_EN.STORY : STORY_RU;
}

function readJsonArray(key) {
  try {
    const raw = profileStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) { return []; }
}

function writeJsonArray(key, arr) {
  try { profileStorage.setItem(key, JSON.stringify([...new Set(arr)])); } catch (e) {}
}

function totalUnlockedMechs() {
  return CLASSES.filter(c => isClassUnlocked(c.id)).length;
}

function hasAnyLevel5Mech() {
  return CLASSES.some(c => c.id !== 'adventurer' && classLevelOf(c.id) >= 5);
}

function readHistoryDataPure() {
  try {
    const raw = profileStorage.getItem(RUN_HISTORY_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (e) {
    return {};
  }
}

function totalRecordedRuns() {
  const data = readHistoryDataPure();
  const classes = data.classes || {};
  let sum = 0;
  for (const row of Object.values(classes)) sum += Number(row?.runs) || 0;
  if (sum > 0) return sum;
  for (const bucket of (data.records || [])) sum += (bucket?.length || 0);
  return sum;
}

function hasRealCombatRun() {
  const data = readHistoryDataPure();
  for (let i = 1; i < (data.records || []).length; i++) {
    if ((data.records[i]?.length || 0) > 0) return true;
  }
  return totalUnlockedMechs() > 1 || readJsonArray(STORY_REGIONS_KEY).length > 0;
}

export function isChronicleUnlocked(id) {
  switch (id) {
    case 'c01_wake': return true;
    case 'c02_simulator': return totalRecordedRuns() > 0 || readJsonArray(STORY_REGIONS_KEY).length > 0 || (S?.turn || 0) > 0;
    case 'c03_decay': return hasRealCombatRun();
    case 'c04_capsules': return totalUnlockedMechs() >= 2;
    case 'c05_half_hangar': return totalUnlockedMechs() >= 5;
    case 'c06_neurolink': return hasAnyLevel5Mech();
    case 'c07_four_planes': {
      const visited = new Set(readJsonArray(STORY_REGIONS_KEY));
      return ['fire', 'air', 'earth', 'water'].every(r => visited.has(r));
    }
    case 'c08_full_roster': return totalUnlockedMechs() >= CLASSES.length;
    default: return false;
  }
}

export function unreadChronicleCount() {
  const read = new Set(readJsonArray(STORY_READ_KEY));
  let count = 0;
  for (const ch of STORY_RU.chronicle) {
    if (ch.id === 'c01_wake') continue;
    if (isChronicleUnlocked(ch.id) && !read.has(ch.id)) count++;
  }
  return count;
}

function markUnlockedChronicleRead() {
  const read = new Set(readJsonArray(STORY_READ_KEY));
  for (const ch of STORY_RU.chronicle) {
    if (isChronicleUnlocked(ch.id)) read.add(ch.id);
  }
  writeJsonArray(STORY_READ_KEY, [...read]);
  updateJournalBadge();
}

export function recordStoryRegionVisited(region, difficulty = 1) {
  if (!['fire', 'air', 'earth', 'water'].includes(region)) return;
  if (Number(difficulty) > 0) {
    const visited = readJsonArray(STORY_REGIONS_KEY);
    if (!visited.includes(region)) {
      visited.push(region);
      writeJsonArray(STORY_REGIONS_KEY, visited);
    }
  }
  updateJournalBadge();
}

export function setStoryEvent(evt) {
  lastEvent = evt;
}

export function queueCapsuleReveal(clsId) {
  if (!clsId || clsId === 'adventurer' || !CLASS_BY_ID[clsId]) return;
  const seen = new Set(readJsonArray(STORY_CAPSULES_KEY));
  if (seen.has(clsId) || pendingCapsules.includes(clsId)) return;
  pendingCapsules.push(clsId);
  lastEvent = 'after_capsule';
}

export function noteRunFinishedStory(runState) {
  if (!runState) return;
  if (runState.mode === 'classic' && Number(runState.difficulty) === 0) {
    lastEvent = 'after_sim';
  } else if (runState.won && runState.mode === 'sprint') {
    lastEvent = 'after_sprint_win';
  } else if ((runState.unlocksThisRun || 0) > 0) {
    lastEvent = 'after_capsule';
  } else if ((runState.turn || 0) <= 15 && !runState.won) {
    lastEvent = 'after_early_death';
  } else if ((runState.trophiesThisRun || 0) === 0) {
    lastEvent = 'after_empty_raid';
  }
  updateJournalBadge();
}

export function getGameoverStoryRemark(runState) {
  const pack = L().gameoverRemarks;
  if (!runState) return pack.empty;
  if (runState.mode === 'classic' && Number(runState.difficulty) === 0) return pack.sim;
  if (runState.won && runState.mode === 'sprint') return pack.sprintWin;
  if ((runState.unlocksThisRun || 0) > 0) return pack.withUnlock;
  if ((runState.trophiesThisRun || 0) > 0) return pack.withUpgrade;
  if (runState.mode === 'pretzel') return pack.pretzel;
  if ((runState.turn || 0) <= 15) return pack.early;
  if ((runState.turn || 0) >= 80) return pack.deep;
  return pack.empty;
}

export function getRegionStoryRemark(region) {
  const pack = L().regionRemarks;
  return pack[region] || pack.earth;
}

export function updateRegionLoreUi(region = RAID_REGION) {
  const line = el('region-lore-line');
  if (line) line.textContent = getRegionStoryRemark(region);
  updateSimulatorNoteUi();
}

export function updateSimulatorNoteUi() {
  const note = el('difficulty-sim-note');
  if (!note) return;
  const mode = el('mode-select')?.value || 'classic';
  const diff = Number(qs('#difficulty-select')?.value ?? 1);
  const showSim = mode === 'classic' && diff === 0;
  note.textContent = L().simNote;
  note.hidden = !showSim;
}

// --- Garage Comms (contextual + random banter) ------------------------------

function pickRandomBanter() {
  const pack = L();
  const selId = getSelectedClassId?.() || 'adventurer';
  const pilotLines = (selId !== 'adventurer' && isClassUnlocked(selId) && pack.pilotBanter?.[selId]) || [];
  const pool = [];
  const dedFace = pilotArtPath('Human', 'portrait');
  pack.dedBanter.forEach((text, i) => {
    pool.push({ key: `ded:${i}`, speaker: pack.dedShort, avatar: dedFace, text });
  });
  if (pilotLines.length) {
    const cls = CLASS_BY_ID[selId];
    const pFace = pilotArtPath(cls.race, 'portrait');
    const pName = pack.dossiers?.[selId]?.callsign || cls.raceName;
    // Give the selected pilot higher weight so switching mechs feels reactive.
    for (let w = 0; w < 4; w++) {
      pilotLines.forEach((text, i) => {
        pool.push({ key: `pilot:${selId}:${i}`, speaker: pName, avatar: pFace, text });
      });
    }
  }
  const filtered = pool.filter(item => item.key !== lastBanterKey);
  const list = filtered.length ? filtered : pool;
  const pick = list[Math.floor(Math.random() * list.length)] || pool[0];
  lastBanterKey = pick.key;
  return pick;
}

function pickContextualComms() {
  const pack = L();
  const dedFace = pilotArtPath('Human', 'portrait');
  if (lastEvent && pack.contextLines?.[lastEvent]) {
    const ev = lastEvent;
    lastEvent = null;
    return { key: `ctx:${ev}`, speaker: pack.dedShort, avatar: dedFace, text: pack.contextLines[ev], isContext: true };
  }
  if (!currentComms && totalRecordedRuns() === 0 && totalUnlockedMechs() === 1) {
    return { key: 'ctx:first_entry', speaker: pack.dedShort, avatar: dedFace, text: pack.contextLines.first_entry, isContext: true };
  }
  return pickRandomBanter();
}

export function renderGarageComms({ forceRandom = false, refreshSame = false } = {}) {
  const bar = el('garage-comms-bar');
  if (!bar) return;
  const pack = L();
  if (refreshSame && currentComms) {
    // Re-translate current comms key cleanly on language switch.
    const key = currentComms.key || '';
    if (key.startsWith('ctx:')) {
      const ev = key.slice(4);
      currentComms = {
        ...currentComms,
        speaker: pack.dedShort,
        text: pack.contextLines[ev] || pack.dedBanter[0],
      };
    } else if (key.startsWith('ded:')) {
      const idx = Number(key.slice(4)) || 0;
      currentComms = {
        ...currentComms,
        speaker: pack.dedShort,
        text: pack.dedBanter[idx] || pack.dedBanter[0],
      };
    } else if (key.startsWith('pilot:')) {
      const [, cid, idxStr] = key.split(':');
      const idx = Number(idxStr) || 0;
      const cls = CLASS_BY_ID[cid];
      currentComms = {
        ...currentComms,
        speaker: pack.dossiers?.[cid]?.callsign || cls?.raceName || pack.dedShort,
        text: pack.pilotBanter?.[cid]?.[idx] || pack.dedBanter[0],
      };
    }
  } else if (forceRandom) {
    currentComms = pickRandomBanter();
  } else if (lastEvent || !currentComms) {
    currentComms = pickContextualComms();
  }
  const avatar = el('garage-comms-avatar');
  const speaker = el('garage-comms-speaker');
  const text = el('garage-comms-text');
  if (avatar && currentComms.avatar) avatar.src = currentComms.avatar;
  if (speaker) speaker.textContent = currentComms.speaker;
  if (text) text.textContent = currentComms.text;
  updateJournalBadge();
}

export function updateJournalBadge() {
  const badge = el('garage-journal-badge');
  if (!badge) return;
  const unread = unreadChronicleCount();
  badge.hidden = unread === 0;
  badge.textContent = unread > 0 ? String(unread) : '';
}

// --- Intro Briefing modal ---------------------------------------------------

function renderStoryIntroStep() {
  const pack = L();
  const steps = pack.introSteps;
  const idx = Math.max(0, Math.min(steps.length - 1, introStep));
  const step = steps[idx];
  const isDed = step.speaker === 'ded';
  const portrait = el('story-intro-avatar');
  const aiGlyph = el('story-intro-ai-glyph');
  const speakerEl = el('story-intro-speaker');
  const textEl = el('story-intro-text');
  const nextBtn = el('story-intro-next');
  const skipBtn = el('story-intro-skip');
  const dots = el('story-intro-dots');
  const kicker = el('story-intro-kicker');
  if (kicker) kicker.textContent = tx('КАНАЛ ГАРАЖА · АКТИВАЦИЯ ИИ', 'storyIntroKicker');
  if (portrait) {
    portrait.src = pilotArtPath('Human', 'portrait');
    portrait.hidden = !isDed;
  }
  if (aiGlyph) aiGlyph.hidden = isDed;
  if (speakerEl) {
    speakerEl.textContent = isDed ? pack.dedName : pack.aiName;
    speakerEl.classList.toggle('is-ai', !isDed);
  }
  if (textEl) textEl.textContent = step.text;
  if (nextBtn) {
    nextBtn.textContent = idx === steps.length - 1
      ? tx('Активировать протокол → В гараж', 'storyIntroFinish')
      : tx('Дальше →', 'storyIntroNext');
  }
  if (skipBtn) skipBtn.textContent = tx('Пропустить', 'storyIntroSkip');
  if (dots) {
    dots.innerHTML = steps.map((_, i) => `<i class="${i === idx ? 'on' : (i < idx ? 'done' : '')}"></i>`).join('');
  }
}

export function openStoryIntro(auto = false) {
  const modal = el('story-intro-modal');
  if (!modal) return false;
  if (auto) {
    if (STORY_INTRO_OPEN || S || PROFILE_PREFIX === null) return false;
    if (TELEGRAM_PROFILE && telegramProfileId() !== PROFILE_ID) return false;
    if (introShownForProfile.has(PROFILE_PREFIX)) return false;
    introShownForProfile.add(PROFILE_PREFIX);
  }
  introStep = 0;
  STORY_INTRO_OPEN = true;
  renderStoryIntroStep();
  modal.hidden = false;
  modal.classList.add('show');
  el('story-intro-next')?.focus?.({ preventScroll: true });
  return true;
}

export function closeStoryIntro() {
  if (!STORY_INTRO_OPEN) return;
  STORY_INTRO_OPEN = false;
  try { profileStorage.setItem(STORY_INTRO_KEY, '1'); } catch (e) {}
  const modal = el('story-intro-modal');
  if (modal) { modal.classList.remove('show'); modal.hidden = true; }
  renderGarageComms();
  maybeShowCapsuleReveal();
}

let storyIntroTimer = 0;
let autoIntroSuppressed = false;

export function suppressAutoStoryIntro() {
  autoIntroSuppressed = true;
  if (storyIntroTimer) { clearTimeout(storyIntroTimer); storyIntroTimer = 0; }
}

export function scheduleStoryIntro(delayMs = 80) {
  if (autoIntroSuppressed) return;
  if (storyIntroTimer) clearTimeout(storyIntroTimer);
  storyIntroTimer = setTimeout(() => {
    storyIntroTimer = 0;
    if (!autoIntroSuppressed) maybeShowStoryIntro();
  }, delayMs);
}

export function maybeShowStoryIntro() {
  if (autoIntroSuppressed || !storyBooted || STORY_INTRO_OPEN || STORY_CAPSULE_OPEN || STORY_JOURNAL_OPEN || S || PROFILE_PREFIX === null) return false;
  if (TELEGRAM_PROFILE && telegramProfileId() !== PROFILE_ID) return false;
  if (el('updates-modal')?.classList.contains('show')) return false;
  if (el('class-editor') && !el('class-editor').hidden) return false;
  try {
    if (profileStorage.getItem(STORY_INTRO_KEY) === '1') return false;
  } catch (e) { return false; }
  // Veteran players who already have runs or unlocked mechs skip auto-intro
  // (they can always replay it from the Ship Log).
  if (totalRecordedRuns() > 0 || totalUnlockedMechs() > 1) {
    try { profileStorage.setItem(STORY_INTRO_KEY, '1'); } catch (e) {}
    return false;
  }
  return openStoryIntro(true);
}

// --- Stasis Capsule unlock modal --------------------------------------------

let activeCapsuleClsId = null;

function renderCapsuleModal(clsId) {
  const cls = CLASS_BY_ID[clsId];
  if (!cls) return;
  const pack = L();
  const dossier = pack.dossiers?.[clsId] || STORY_RU.dossiers[clsId];
  const mechName = isEn() ? (LOCALE_EN.CLASSES?.[clsId]?.name || cls.name) : cls.name;
  const kicker = el('story-capsule-kicker');
  const title = el('story-capsule-title');
  const sub = el('story-capsule-sub');
  const avatar = el('story-capsule-avatar');
  const mechImg = el('story-capsule-mech');
  const pilotQuote = el('story-capsule-pilot-quote');
  const dedAvatar = el('story-capsule-ded-avatar');
  const dedReply = el('story-capsule-ded-reply');
  const okBtn = el('story-capsule-close');
  if (kicker) kicker.textContent = tx('СТАЗИС-КАПСУЛА ВСКРЫТА', 'storyCapsuleKicker');
  if (title) title.textContent = dossier?.callsign || cls.raceName;
  if (sub) sub.textContent = tx('Мех «{mech}» возвращён в гараж', 'storyCapsuleSub', { mech: mechName });
  if (avatar) avatar.src = pilotArtPath(cls.race, 'portrait');
  if (mechImg) mechImg.src = `miniapp_preview/assets/mech_${cls.id}.webp`;
  if (pilotQuote) pilotQuote.textContent = dossier?.quote || '';
  if (dedAvatar) dedAvatar.src = pilotArtPath('Human', 'portrait');
  if (dedReply) dedReply.textContent = `${pack.dedShort}: ${dossier?.dedReply || ''}`;
  if (okBtn) okBtn.textContent = tx('Принять в ангар', 'storyCapsuleAccept');
}

export function showCapsuleReveal(clsId, { markSeen = true } = {}) {
  const modal = el('story-capsule-modal');
  if (!modal || !CLASS_BY_ID[clsId]) return false;
  activeCapsuleClsId = clsId;
  STORY_CAPSULE_OPEN = true;
  if (markSeen) {
    const seen = readJsonArray(STORY_CAPSULES_KEY);
    if (!seen.includes(clsId)) {
      seen.push(clsId);
      writeJsonArray(STORY_CAPSULES_KEY, seen);
    }
  }
  renderCapsuleModal(clsId);
  modal.hidden = false;
  modal.classList.add('show');
  el('story-capsule-close')?.focus?.({ preventScroll: true });
  return true;
}

export function closeCapsuleReveal() {
  if (!STORY_CAPSULE_OPEN) return;
  STORY_CAPSULE_OPEN = false;
  activeCapsuleClsId = null;
  const modal = el('story-capsule-modal');
  if (modal) { modal.classList.remove('show'); modal.hidden = true; }
  if (pendingCapsules.length) {
    const next = pendingCapsules.shift();
    showCapsuleReveal(next);
  }
}

export function maybeShowCapsuleReveal() {
  if (STORY_INTRO_OPEN || STORY_CAPSULE_OPEN || STORY_JOURNAL_OPEN || !pendingCapsules.length) return false;
  if (el('updates-modal')?.classList.contains('show')) return false;
  const next = pendingCapsules.shift();
  return showCapsuleReveal(next);
}

// --- Ship Log (Chronicle + Pilot Dossiers) ----------------------------------

export function renderStoryJournal() {
  const pack = L();
  const titleEl = el('story-journal-title');
  const subEl = el('story-journal-sub');
  const tabChron = el('story-tab-chronicle');
  const tabDoss = el('story-tab-dossiers');
  const closeBtn = el('story-journal-close');
  const body = el('story-journal-body');
  if (titleEl) titleEl.textContent = tx('Бортовой журнал', 'storyJournalTitle');
  if (subEl) {
    subEl.textContent = tx('Мехопарк: {have} / {total}', 'storyJournalProgress', {
      have: totalUnlockedMechs(),
      total: CLASSES.length,
    });
  }
  if (tabChron) {
    tabChron.textContent = tx('Хроника', 'storyTabChronicle');
    tabChron.classList.toggle('is-active', journalTab === 'chronicle');
    tabChron.setAttribute('aria-selected', String(journalTab === 'chronicle'));
  }
  if (tabDoss) {
    tabDoss.textContent = tx('Досье пилотов', 'storyTabDossiers');
    tabDoss.classList.toggle('is-active', journalTab === 'dossiers');
    tabDoss.setAttribute('aria-selected', String(journalTab === 'dossiers'));
  }
  if (closeBtn) closeBtn.textContent = tx('Закрыть', 'btnClose');
  if (!body) return;

  body.innerHTML = '';
  if (journalTab === 'chronicle') {
    for (const ch of pack.chronicle) {
      const unlocked = isChronicleUnlocked(ch.id);
      const card = document.createElement('article');
      card.className = `story-chronicle-item${unlocked ? ' is-open' : ' is-locked'}`;
      card.dataset.chronicleId = ch.id;
      const head = document.createElement('div');
      head.className = 'story-chronicle-head';
      head.innerHTML = `<span class="story-chronicle-num">#${ch.num}</span><h4>${unlocked ? ch.title : tx('Сигнал зашифрован', 'storyChronicleLockedTitle')}</h4>`;
      card.appendChild(head);
      const p = document.createElement('p');
      p.textContent = unlocked ? ch.body : ch.hint;
      card.appendChild(p);
      if (unlocked && ch.hasReplay) {
        const replay = document.createElement('button');
        replay.type = 'button';
        replay.className = 'btn secondary small story-replay-intro-btn';
        replay.id = 'story-replay-intro-btn';
        replay.textContent = tx('📡 Пересмотреть вводный брифинг', 'storyReplayIntro');
        replay.addEventListener('click', () => {
          closeStoryJournal();
          openStoryIntro(false);
        });
        card.appendChild(replay);
      }
      body.appendChild(card);
    }
    markUnlockedChronicleRead();
  } else {
    for (const cls of CLASSES) {
      const unlocked = isClassUnlocked(cls.id);
      const dossier = pack.dossiers?.[cls.id] || STORY_RU.dossiers[cls.id];
      const mechName = isEn() ? (LOCALE_EN.CLASSES?.[cls.id]?.name || cls.name) : cls.name;
      const card = document.createElement('article');
      card.className = `story-dossier-card${unlocked ? ' is-open' : ' is-locked'}`;
      card.dataset.dossierId = cls.id;
      const img = document.createElement('img');
      img.className = 'story-dossier-avatar';
      img.src = pilotArtPath(cls.race, 'portrait');
      img.alt = unlocked ? (dossier?.callsign || cls.raceName) : '';
      img.decoding = 'async';
      card.appendChild(img);

      const info = document.createElement('div');
      info.className = 'story-dossier-info';
      const h4 = document.createElement('h4');
      h4.textContent = unlocked
        ? `${dossier?.callsign || cls.raceName} · ${mechName}`
        : `${mechName} · ${tx('Стазис-капсула потеряна', 'storyDossierMissing')}`;
      info.appendChild(h4);

      const bio = document.createElement('p');
      bio.className = 'story-dossier-bio';
      bio.textContent = unlocked
        ? (dossier?.bio || '')
        : tx('Сигнал потерян в элементальных планах. Ищи особых врагов со сложности «Нормальная» и выше.', 'storyDossierLockedHint');
      info.appendChild(bio);

      if (unlocked && dossier?.quote) {
        const q = document.createElement('blockquote');
        q.className = 'story-dossier-quote';
        q.textContent = dossier.quote;
        info.appendChild(q);
      }
      if (unlocked && cls.id !== 'adventurer') {
        const replay = document.createElement('button');
        replay.type = 'button';
        replay.className = 'story-capsule-replay-link';
        replay.textContent = tx('Сцена разморозки ↻', 'storyReplayCapsule');
        replay.addEventListener('click', () => {
          closeStoryJournal();
          showCapsuleReveal(cls.id, { markSeen: false });
        });
        info.appendChild(replay);
      }
      card.appendChild(info);
      body.appendChild(card);
    }
  }
}

export function openStoryJournal(tab = 'chronicle') {
  const modal = el('story-journal-modal');
  if (!modal) return false;
  journalTab = tab === 'dossiers' ? 'dossiers' : 'chronicle';
  STORY_JOURNAL_OPEN = true;
  renderStoryJournal();
  modal.hidden = false;
  modal.classList.add('show');
  el('story-journal-close')?.focus?.({ preventScroll: true });
  return true;
}

export function closeStoryJournal() {
  if (!STORY_JOURNAL_OPEN) return;
  STORY_JOURNAL_OPEN = false;
  const modal = el('story-journal-modal');
  if (modal) { modal.classList.remove('show'); modal.hidden = true; }
  updateJournalBadge();
}

export function refreshStoryUiForLanguage() {
  renderGarageComms({ refreshSame: true });
  updateRegionLoreUi(RAID_REGION);
  if (STORY_INTRO_OPEN) renderStoryIntroStep();
  if (STORY_CAPSULE_OPEN && activeCapsuleClsId) renderCapsuleModal(activeCapsuleClsId);
  if (STORY_JOURNAL_OPEN) renderStoryJournal();
}

export function initStoryLore() {
  el('garage-comms-next')?.addEventListener('click', () => { renderGarageComms({ forceRandom: true }); });
  el('garage-comms-msg')?.addEventListener('click', () => { renderGarageComms({ forceRandom: true }); });
  el('garage-journal-btn')?.addEventListener('click', () => { openStoryJournal('chronicle'); });

  el('story-intro-next')?.addEventListener('click', () => {
    const total = L().introSteps.length;
    if (introStep + 1 < total) {
      introStep++;
      renderStoryIntroStep();
    } else {
      closeStoryIntro();
    }
  });
  el('story-intro-skip')?.addEventListener('click', () => { closeStoryIntro(); });
  el('story-intro-modal')?.addEventListener('keydown', event => {
    if (!STORY_INTRO_OPEN) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeStoryIntro(); }
  });

  el('story-capsule-close')?.addEventListener('click', () => { closeCapsuleReveal(); });
  el('story-capsule-modal')?.addEventListener('click', event => {
    if (event.target === el('story-capsule-modal')) closeCapsuleReveal();
  });
  el('story-capsule-modal')?.addEventListener('keydown', event => {
    if (!STORY_CAPSULE_OPEN) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeCapsuleReveal(); }
  });

  el('story-tab-chronicle')?.addEventListener('click', () => { journalTab = 'chronicle'; renderStoryJournal(); });
  el('story-tab-dossiers')?.addEventListener('click', () => { journalTab = 'dossiers'; renderStoryJournal(); });
  el('story-journal-close')?.addEventListener('click', () => { closeStoryJournal(); });
  el('story-journal-x')?.addEventListener('click', () => { closeStoryJournal(); });
  el('story-journal-modal')?.addEventListener('click', event => {
    if (event.target === el('story-journal-modal')) closeStoryJournal();
  });
  el('story-journal-modal')?.addEventListener('keydown', event => {
    if (!STORY_JOURNAL_OPEN) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeStoryJournal(); }
  });

  qs('#difficulty-select')?.addEventListener('change', () => {
    updateSimulatorNoteUi();
    const diff = Number(qs('#difficulty-select')?.value ?? 1);
    if (diff === 3) setStoryEvent('diff_nightmare');
    else if (diff === 0) setStoryEvent('diff_sim');
  });

  storyBooted = true;
  renderGarageComms();
  updateRegionLoreUi(RAID_REGION);
  maybeShowStoryIntro();
}

export function getStoryStateSnapshot() {
  return {
    introOpen: STORY_INTRO_OPEN,
    capsuleOpen: STORY_CAPSULE_OPEN,
    journalOpen: STORY_JOURNAL_OPEN,
    introSeen: profileStorage.getItem(STORY_INTRO_KEY) === '1',
    pendingCapsules: [...pendingCapsules],
    unreadChronicle: unreadChronicleCount(),
    unlockedChronicle: STORY_RU.chronicle.filter(c => isChronicleUnlocked(c.id)).map(c => c.id),
    currentComms,
  };
}
