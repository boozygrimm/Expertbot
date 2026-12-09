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
import { runScore } from './board_combat.js';
import { consumePendingFestiveComms, getFestiveGearQuote, getFestivePilotName, hasMechCardGarland, hasPendingFestiveComms, hasPilotSantaHat, isSeasonalModalOpen, pilotPortraitForFestiveGear } from './seasonal_event.js';
import { isAdventModalOpen } from './advent_cosmetics.js';
import { getValentineComms, hasPendingValentineComms, isValentineModalOpen, markValentineCommsPresented, peekPendingValentineComms } from './valentine_event.js';

export const STORY_INTRO_KEY = 'raid:storyIntroSeen';
export const STORY_REGIONS_KEY = 'raid:storyVisitedRegions';
export const STORY_READ_KEY = 'raid:storyReadChronicle';
export const STORY_CAPSULES_KEY = 'raid:storySeenCapsules';

export let STORY_INTRO_OPEN = false;
export let STORY_CAPSULE_OPEN = false;
export let STORY_JOURNAL_OPEN = false;

let introStep = 0;
let journalTab = 'chronicle';
let activeDossierId = null;
let pendingCapsules = [];
let lastEvent = null;
let lastBanterKey = '';
const recentBanterKeys = [];
let commsAutoTimer = 0;
let currentComms = null, currentCommsProfile = undefined;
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
      bio: 'Способна просчитать траекторию боя на семь ходов вперёд и зарядить навыки из мана-зелий. Единственный минус — её мех рассыпается от резкого сквозняка.',
      quote: '«Вероятность моей эвакуации составляла 4,7%. Статистически я всё ещё сплю.»',
      dedReply: '«Мозги золотые, корпус хрустальный. Не давай на неё дышать — простудится.»',
    },
    ranger: {
      callsign: 'Биохимик',
      bio: 'Предпочитает расстреливать тварей издали стрелками и возиться со склянками. Бронелисты сняла добровольно — «чтобы не мешали тонкой работе».',
      quote: '«Не трогайте левый подсумок! Там культура, которая не любит резких движений.»',
      dedReply: '«В ближний её не пихай — броню она сняла ещё до Щелчка, чтобы колбы не звенели.»',
    },
    rogue: {
      callsign: 'Снабженец',
      bio: 'Главный завхоз прежнего мехопарка. Вынесет золото даже из пустого кармана, но щиты у неё подозрительно часто оказываются «списанными со склада».',
      quote: '«О, гараж на месте! А ящик с запчастями за третьей колонной никто не трогал?»',
      dedReply: '«Золото тащит исправно. Только щиты проверяй — часть она ещё до Щелчка на бумаге списала.»',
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
      bio: 'Перфекционистка тяжёлых комбинаций: брезгует короткими связками из трёх клеток, зато на десятой клетке выжимает гарантированный максимум.',
      quote: '«Мелочиться на три шага? Не мой профиль. Либо по-крупному, либо вообще не встаю.»',
      dedReply: '«Гордая чертовка. Давай ей длинные связки — на мелочёвке просто обижается и не собирает.»',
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
      id: 'c09_beer',
      num: '04',
      title: 'Клуб «Подержи моё пиво»',
      hint: 'Откроется после первого боевого рейда (от «Нормальной»)',
      body: 'В радиосети уцелевших секторов вечно спорят: «Тебе просто повезло с раздачей, а мне одни черепа сыпались!» Тогда Дед припаял к терминалу Общего топа повторитель чужих сидов. Жмёшь «Лучше!» — портал разворачивает точно то же поле, тех же особых тварей и даже выдаёт чужого меха по временной доверенности. Никаких отмазок на рандом — только дружеский спор, недельная таблица «Вызовы» и золотая, серебряная или бронзовая наградная арка на нише меха для топ-3 недели.',
    },
    {
      id: 'c04_capsules',
      num: '05',
      title: 'Стазис-капсулы у особых врагов',
      hint: 'Откроется после спасения первого потерянного меха',
      body: 'Особые твари планов редкость, но именно они таскают уцелевшие стазис-капсулы с пропавшими пилотами и модули калибровки. «Авантюрист» не умеет улучшаться сам, зато исправно вытаскивает из планов чужие машины. Остальные мехи могут и спасать коллег, и расти в уровне.',
    },
    {
      id: 'c07_four_planes',
      num: '06',
      title: 'Карта четырёх планов',
      hint: 'Откроется после вылазок во все 4 плана (Кузня, Разлом, Лес, Храм)',
      body: 'Пылающая кузня, Небесный разлом, Забытый лес и Затопленный храм — четыре осколка одного мира. Датчики ИИ фиксируют странную закономерность: портал перестраивает облик врагов под стихию плана, но законы стали внутри остаются едиными.',
    },
    {
      id: 'c05_half_hangar',
      num: '07',
      title: 'Половина ангара в строю',
      hint: 'Откроется, когда в гараже будет 5 и более мехов',
      body: 'Дед признался: до Щелчка гараж был не просто свалкой, а базой быстрого реагирования на стыке стихий. Когда половина машин снова загудела в боксах, даже старый портал перестал искрить через раз. Похоже, система помнит прежний порядок.',
    },
    {
      id: 'c06_neurolink',
      num: '08',
      title: 'Свободный нейролинк',
      hint: 'Откроется, когда любой мех достигнет 5-го уровня',
      body: 'К пятому уровню калибровки защитная привязка меха к родному пилоту снимается. Координатор получает право пересаживать размороженных пилотов между машинами — комбинируя плюсы одного пилота с арсеналом другого меха.',
    },
    {
      id: 'c08_full_roster',
      num: '09',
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
    after_beer_win: 'Красиво обошёл соперника на его же сиде! Загляни в недельную таблицу «Вызовов».',
    after_beer_miss: 'Чужой рекорд оказался крепким орешком. Ничего — теперь знаешь расклад, давай реванш!',
    beer_beaten_by_rival: 'Эй, Координатор! Пока мы тут болты крутили, кто-то побил наш рекорд на том же сиде! Баннер сверху — пора брать реванш!',
    beer_frame_earned: 'Ого, да у нас тут чемпион прошлой недели! Наградная арка на нише меха — покажи её в бою.',
    mode_sprint: 'Спринт на 100 ходов: всё вдвое быстрее, навыки жирнее, а враги злятся без раскачки. Не моргай.',
    mode_pretzel: 'Крендель! Завязывай цепочки крест-накрест по диагонали — обычные линии тут очков не дают.',
    diff_nightmare: 'На «Кошмар» собрался? Ладно, страховку всё равно оформлять уже некому.',
    diff_sim: '«Лёгкий» — это наш гаражный симулятор-тренажёр. Отработать связки можно, а трофеи там бутафорские.',
    roster_half: 'Половина старого парка уже на ногах. Портал гудит ровнее, да и в ангаре стало шумнее.',
    roster_full: 'Все десять машин в сборе! Не думал, что доживу до этого, железная голова.',
  },
  beerTabPitches: [
    'Дед: «Кричат в рацию, что им „рандом подкрутил“? Жми „Лучше!“ в Общем топе — тот же сид, тот же мех, никаких отмазок!»',
    'Дед: «Наградная арка в бою — штука серьёзная. Топ-3 недели могут носить её всю следующую неделю, чтоб все знали, кто отличился.»',
    'Дед: «Мех у соперника закрыт? Не беда — для вызова выдаём по временной доверенности. Только поцарапаешь — полируешь сам!»',
    'Дед: «Обычный Топ и сохранения мы не трогаем — тут чисто гаражный спор на одном и том же сиде. Покажем соперникам класс!»',
  ],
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
    'Если мех дымится, но едет — это не поломка, это режим повышенной харизмы.',
    'Замотал левый сервопривод синей изолентой. Теперь держится крепче, чем заводская сварка.',
    'Попросил ИИ-координатора сварить кофе. Он ответил, что у меня низкий приоритет. Хам железный.',
    'У нас в ангаре строгое правило: кто сломал чайник, тот чистит портал зубной щёткой.',
    'Сегодня снилось, что я собрал цепочку на всё поле. Проснулся — а в руке пульт от тельфера.',
    'Говорят, Лич боится длинных мечей. А по-моему, он просто завидует, что у нас ещё есть колени.',
    'Кто опять сушил портянки на выхлопе «Авантюриста»? В кабине пахнет как в склепе!',
    'В Затопленном храме главное — не зевать. Иначе выйдешь с полными сапогами магии и лягушек.',
    'В Пылающей кузне так жарко, что бутерброд в бардачке сам превращается в гренку.',
    'Небесный разлом красивый, спору нет. Только сквозняк такой, что у меня кепку в другой план унесло.',
    'Забытый лес называется забытым, потому что туда все заходят за дровами и забывают, зачем пришли.',
    'Опять кто-то прикрутил к мечу лишнюю шестерёнку. Зато тикает солидно, как дедушкины часы.',
    'Если зелье булькает и светится зелёным — не пей его. Кидай во врагов, им полезнее.',
    'Мой рецепт победы: бери щит покрепче, меч подлиннее и делай вид, что так и задумано.',
    'Проверил прогноз по планам: местами осадки из гоблинов, к вечеру ожидается босс.',
    'Надоело объяснять молодёжи: красная лампочка на приборке — это не дискотека, а повод лечиться!',
    'Слышал, в соседнем секторе мехи на автопилоте ходят. Ну да, прямо в первую же канаву.',
    'Когда на поле три аптечки подряд, а HP полное — это закон подлости, а не баг портала.',
    'Снабженец уверяет, что золото не пахнет. Ещё как пахнет — особенно после взрыва Камикадзе.',
    'Запомни, Координатор: один вовремя нажатый навык экономит три ведра шпаклёвки для брони.',
    'Если босс смотрит на тебя слишком добро — значит, он уже посчитал твой урон и хихикает.',
    'Проверил инвентарь: три гайки, полтермоса и инструкция от микроволновки. К рейду готов!',
    'У «Авантюриста» пробег как до Луны и обратно. Зато характер — как у старого трактора: прёт везде.',
    'Иногда хочется просто порыбачить. Жаль, в Затопленном храме рыба сама тебя ловит.',
    'Видишь сломанный щит на поле? Не морщись — иногда и полщита спасает от визита к механику.',
    'Штурмовик опять спорит с Тактиком, что лучше: кулак или формула. Ставлю на мой гаечный ключ.',
    'Кто выключил свет в третьем боксе? А, это Проломщик просто встал перед лампочкой.',
    'Термос держит кипяток с прошлого вторника. Вот бы броню из такой же стали делали!',
    'Если цепочка сорвалась на последней клетке — не ругайся в рацию. Портал всё слышит и мстит.',
    'Надо бы подмести ангар… но тогда мы потеряем три редких болта и половину истории гаража.',
    'Прикрутил к Общему топу кнопку «Лучше!». Говоришь, сопернику просто повезло? Бери его сид и покажи класс!',
    'В вызове «Подержи моё пиво» мех соперника выдаётся в аренду, даже если у тебя он ещё в стазисе. Только без вмятин возвращай!',
    'Топ-3 недели в «Вызовах» получают наградную арку на нишу меха в бою. Блестит так, что боссы щурятся!',
    'Побили твой рекорд на твоём же сиде? Не дуйся — открой Общий топ и попробуй обойти другой рекорд!',
    'Обожаю этот наш гаражный клуб «Подержи моё пиво»: один и тот же сид, те же особые твари — на рандом уже не спишешь!',
    'Заглянул в таблицу «Вызовы» — там уже битва за золотую рамку идёт жарче, чем в Пылающей кузне.',
    'Спокойно, Координатор: забеги-вызовы не затирают твои обычные сохранения и не портят Общий топ. Чистый спортивный азарт!',
    'Вчера кто-то кричал в эфире: «Да на этом сиде больше двух тысяч не выжать!» Через час его побили на пятьсот очков. Классика!',
    'Возьмёшь золотую рамку в воскресенье — в понедельник отполирую арку «Авантюриста» до блеска!',
    'Снабженец пытался продавать чужие сиды из Топа по сто монет. Пришлось напомнить, что кнопка «Лучше!» бесплатная.',
  ],
  pilotBanter: {
    barbarian: [
      'Штурмовик: «Щиты придумали те, кто промахивается. Загружай меня в портал — кулаки чешутся.»',
      'Штурмовик: «Дед опять прячет мой топор. Говорит, я им ворота гаража поцарапал. Ну, чуть-чуть.»',
      'Штурмовик: «План простой: захожу, машу железякой, выхожу с трофеями. Где тут сложная тактика?»',
      'Штурмовик: «Попытался открыть банку тушёнки топором. Банка сдалась, стол тоже.»',
      'Штурмовик: «Если враг большой — значит, по нему сложнее промахнуться. Обожаю математику!»',
      'Штурмовик: «Кто там в Топе хвастается? Сейчас на том же сиде покажу, как надо бить!»',
      'Штурмовик: «Взял чужого меха в аренду на вызов — мелковат, зато теперь знаю, на чём соперник поставил рекорд!»',
    ],
    mage: [
      'Тактик: «Расчёт показывает: лишнее мана-зелье эффективнее лишнего пафоса. Проверь мои слоты.»',
      'Тактик: «Да, у меня мало HP. Зато я красиво уклоняюсь… теоретически.»',
      'Тактик: «Я составил 14-шаговый план боя. Штурмовик порвал его и сказал, что ему хватит одного шага.»',
      'Тактик: «Элементальные планы нарушают законы термодинамики. Меня это бесит, поэтому я их жгу.»',
      'Тактик: «Координатор, если вдруг я загорюсь — сначала спасай мои расчёты, потом меня.»',
      'Тактик: «Одинаковый сид и одинаковый порядок особых врагов — наконец-то чистый научный эксперимент без отмазок на рандом!»',
      'Тактик: «Я проанализировал Топ-1 недели в „Вызовах“. Чтобы побить его на +1000, нужно ровно три мана-зелья и ноль паники.»',
    ],
    ranger: [
      'Биохимик: «Броня тяжёлая, а стрелы лёгкие. Держим дистанцию — и никто не поцарапает мои колбы.»',
      'Биохимик: «Дед попробовал мой эликсир вместо чая. Теперь чинит „Авантюриста“ вдвое быстрее.»',
      'Биохимик: «Не трогайте зелёную пробирку в холодильнике! Это не смузи, это кислотный растворитель.»',
      'Биохимик: «Стрелять издалека — не трусость, а уважение к личному пространству монстров.»',
      'Биохимик: «Я добавил в мазь от царапин щепотку магии. Царапина зажила, но мех теперь светится в темноте.»',
      'Биохимик: «Одинаковый сид — отличный опыт: посмотрим, чья смесь зелий приведёт к большему счёту!»',
      'Биохимик: «Кто-то побил мой рекорд на том же сиде? Интересно, какую дозировку зелий он намешал… пойду проверю в „Вызовах“!»',
    ],
    rogue: [
      'Снабженец: «Сломанные щиты? Это не брак, это облегчённая комплектация! Зато монеты сами липнут.»',
      'Снабженец: «Если найдёшь в плане золотой ящик — тащи всё, в гараже разберёмся.»',
      'Снабженец: «Я не ворую детали у коллег, я провожу внеплановое перераспределение ресурсов.»',
      'Снабженец: «Дед, клянусь: этот мешок монет сам запрыгнул мне в багажник!»',
      'Снабженец: «Скидка для своих: два сломанных щита по цене одного целого. Не благодари.»',
      'Снабженец: «Открываю гаражный тотализатор: ставлю три гайки, что на этой неделе золотую рамку заберём мы!»',
      'Снабженец: «Выдавать закрытого меха в аренду под „Лучше!“ бесплатно?! У меня сердце чуть не встало — я бы брал залог!»',
    ],
    paladin: [
      'Термит: «Чем раньше вылезут твари, тем раньше закончим смену. Разогревай портал.»',
      'Термит: «Смертные враги? Слышал, они берут выходной, когда видят мой бортовой номер.»',
      'Термит: «Люблю запах озона по утрам. Пахнет тем, что план скоро станет тише.»',
      'Термит: «Проверил щит: блестит так, что монстры щурятся. Эффект ослепления в подарок.»',
      'Термит: «Мелочь лезет раньше графика? Отлично, я не люблю сидеть без дела.»',
      'Термит: «Чужой сид? Поджигаем те же самые дрова — только жарче и на тысячу очков выше.»',
      'Термит: «Координатор, сейчас сделаю в „Вызовах“ такой отрыв, что табло задымится.»',
    ],
    priest: [
      'Выживальщик: «Проверил аптечку, запасную аптечку и аптечку для аптечки. Можем выходить.»',
      'Выживальщик: «Чужая броня — дело наживное. Главное — самому не развалиться.»',
      'Выживальщик: «У меня в кабине три литра чая, два пледа и запас бинтов на пол-ангара. Завидуйте.»',
      'Выживальщик: «Монстр ударил меня на всю силу. Я даже печеньку не уронил.»',
      'Выживальщик: «Зачем спешить, если можно пережить всех врагов чисто из вредности?»',
      'Выживальщик: «На одном и том же сиде? Спокойно переживу чужой рекорд — и аптечки ещё останутся.»',
      'Выживальщик: «Соперник в вызове вылетел на 40-м ходу? С моими тремя аптечками я там ещё пообедать успею.»',
    ],
    raider: [
      'Бронник: «Три клетки? Не смеши. Собери мне десятку — вот тогда посмотришь, как надо.»',
      'Бронник: «Короткие цепочки портят карму и статистику. Даёшь размах!»',
      'Бронник: «Я не жадный, я просто уважаю длинные красивые траектории. Мелочь оставьте стажёрам.»',
      'Бронник: «Нарисовал на схеме идеальную цепочку на 14 клеток. Дед сказал, это похоже на спагетти.»',
      'Бронник: «Если палец устал вести цепь — значит, ты наконец-то начал играть правильно.»',
      'Бронник: «Побить чужой рекорд на пять очков — моветон. В „Подержи моё пиво“ обходим красиво, длинными связками и с запасом!»',
      'Бронник: «Золотая рамка вокруг ниши меха? Вот это я понимаю — награда для ценителей размаха.»',
    ],
    warrior: [
      'Проломщик: «Пусть враги будут толще. Дольше звенят, когда по ним бьёшь.»',
      'Проломщик: «Дед сказал не облокачиваться на портал. Портал подвинулся сам, я не виноват.»',
      'Проломщик: «Дверь в гараж опять узковата. Или я за зиму ещё на два центнера поправился?»',
      'Проломщик: «Мне не нужна аптечка, пока на броне меньше пяти вмятин. Для стиля!»',
      'Проломщик: «Снабженец сказал, моя броня стоит как пол-ангара. Значит, я самый ценный сотрудник.»',
      'Проломщик: «Пойду проломлю чужой сид в Общем топе. Мех верну… постараюсь без вмятин!»',
      'Проломщик: «Если кто-то побил мой рекорд — передай, я уже иду в „Вызовы“ за золотой рамкой на следующей неделе!»',
    ],
    assassin: [
      'Перехватчик: «Четвёртый навык уже остыл, пока ты читал это сообщение. Полетели!»',
      'Перехватчик: «Эта лишняя единица HP у врагов — личное оскорбление. Зато держит в тонусе.»',
      'Перехватчик: «Выпил двойной эспрессо из старых запасов Деда. Теперь вижу ходы на два вперёд.»',
      'Перехватчик: «Если моргнёшь во время моего хода — пропустишь три навыка и кофе-брейк.»',
      'Перехватчик: «Оставил монстру 1 HP чисто чтобы он успел удивиться. Ладно, шучу — бесит страшно.»',
      'Перехватчик: «Пока соперник ещё хвастался рекордом в чате, я уже нажал „Лучше!“ и дважды обошёл его сид.»',
      'Перехватчик: «Ещё одна победа в „Вызовах“? Да я вернусь раньше, чем табло успеет обновиться!»',
    ],
  },
  gameoverRemarks: {
    sim: 'Дед: «Тренажёр выключен, симуляция засчитана. Теперь можно и в настоящий портал — за капсулами и рекордами.»',
    sprintWin: 'Дед: «Сто ходов Спринта — и ты ещё на ногах! Старый гараж аплодирует стоя, железная голова.»',
    beerWin: 'Дед: «Обошёл соперника на его же сиде и мехе! Вот теперь пусть чешет затылок и готовит реванш.»',
    beerMiss: 'Дед: «Чужой рекорд пока устоял. Зато ты уже знаешь этот сид — жми реванш и дожимай!»',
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
  for (const row of Object.values(classes)) sum += Number(row?.games ?? row?.runs) || 0;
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
    case 'c09_beer': return hasRealCombatRun() || !!S?.beerChallenge;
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
  if (runState.beerChallenge) {
    const score = Math.max(0, Math.round(runScore()));
    const target = Math.max(0, Math.round(Number(runState.beerChallenge.targetScore || 0)));
    lastEvent = score > target ? 'after_beer_win' : 'after_beer_miss';
  } else if (runState.mode === 'classic' && Number(runState.difficulty) === 0) {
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
  if (runState.beerChallenge) {
    const score = Math.max(0, Math.round(runScore()));
    const target = Math.max(0, Math.round(Number(runState.beerChallenge.targetScore || 0)));
    return score > target ? (pack.beerWin || pack.deep) : (pack.beerMiss || pack.empty);
  }
  if (runState.mode === 'classic' && Number(runState.difficulty) === 0) return pack.sim;
  if (runState.won && runState.mode === 'sprint') return pack.sprintWin;
  if ((runState.unlocksThisRun || 0) > 0) return pack.withUnlock;
  if ((runState.trophiesThisRun || 0) > 0) return pack.withUpgrade;
  if (runState.mode === 'pretzel') return pack.pretzel;
  if ((runState.turn || 0) <= 15) return pack.early;
  if ((runState.turn || 0) >= 80) return pack.deep;
  return pack.empty;
}

export function getBeerTabPitch() {
  const list = L().beerTabPitches || STORY_RU.beerTabPitches;
  if (!Array.isArray(list) || !list.length) return '';
  return list[Math.floor(Math.random() * list.length)] || list[0];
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
  const pool = [];
  const dedFace = pilotArtPath('Human', 'portrait');
  pack.dedBanter.forEach((text, i) => {
    pool.push({ key: `ded:${i}`, classId: 'adventurer', speaker: pack.dedShort, avatar: dedFace, text });
  });
  if (hasPilotSantaHat('adventurer')) {
    pool.push({ key: 'festive:adventurer:hat', classId: 'adventurer', speaker: pack.dedShort, avatar: dedFace, text: getFestiveGearQuote('adventurer', 'hat') });
  }
  if (hasMechCardGarland('adventurer')) {
    pool.push({ key: 'festive:adventurer:garland', classId: 'adventurer', speaker: pack.dedShort, avatar: dedFace, text: getFestiveGearQuote('adventurer', 'garland') });
  }
  // Include all unlocked pilots in the hangar chatter, giving the selected pilot extra weight.
  for (const cls of CLASSES) {
    if (cls.id === 'adventurer' || !isClassUnlocked(cls.id)) continue;
    const lines = pack.pilotBanter?.[cls.id];
    const pFace = pilotArtPath(cls.race, 'portrait');
    const pName = pack.dossiers?.[cls.id]?.callsign || cls.raceName;
    if (lines?.length) {
      const weight = cls.id === selId ? 3 : 1;
      for (let w = 0; w < weight; w++) {
        lines.forEach((text, i) => {
          pool.push({ key: `pilot:${cls.id}:${i}`, classId: cls.id, speaker: pName, avatar: pFace, text });
        });
      }
    }
    if (hasPilotSantaHat(cls.id)) {
      pool.push({ key: `festive:${cls.id}:hat`, classId: cls.id, speaker: pName, avatar: pFace, text: getFestiveGearQuote(cls.id, 'hat') });
    }
    if (hasMechCardGarland(cls.id)) {
      pool.push({ key: `festive:${cls.id}:garland`, classId: cls.id, speaker: pName, avatar: pFace, text: getFestiveGearQuote(cls.id, 'garland') });
    }
  }
  const recentSet = new Set(recentBanterKeys);
  let candidates = pool.filter(item => !recentSet.has(item.key));
  if (!candidates.length) candidates = pool.filter(item => item.key !== lastBanterKey);
  const list = candidates.length ? candidates : pool;
  const pick = list[Math.floor(Math.random() * list.length)] || pool[0];
  lastBanterKey = pick.key;
  recentBanterKeys.push(pick.key);
  if (recentBanterKeys.length > 12) recentBanterKeys.shift();
  return pick;
}

function stopGarageCommsAutoCycle() {
  if (commsAutoTimer) {
    window.clearTimeout(commsAutoTimer);
    commsAutoTimer = 0;
  }
}

function isGarageCommsVisible() {
  if (typeof document === 'undefined' || document.visibilityState === 'hidden') return false;
  const picker = el('class-picker');
  return !!picker && picker.classList.contains('show') && !picker.classList.contains('region-mode-open');
}

// Do not mark a letter shown underneath a modal, in another tab, or outside
// the scrolled Garage viewport. The player's collection remains readable.
function canPresentValentineComms() {
  if (!isGarageCommsVisible() || STORY_INTRO_OPEN || STORY_CAPSULE_OPEN || STORY_JOURNAL_OPEN
      || isSeasonalModalOpen() || isAdventModalOpen() || isValentineModalOpen()
      || el('picker-visual')?.open
      || document.querySelector('.menu-modal.show, .help-modal.show, .modal.show')) return false;
  const bar = el('garage-comms-bar');
  if (!bar) return false;
  for (let node = bar; node; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (node.hidden || style.display === 'none' || style.visibility === 'hidden' || Number.parseFloat(style.opacity) === 0) return false;
  }
  const rect = bar.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0 || rect.bottom <= 0 || rect.right <= 0
      || rect.top >= window.innerHeight || rect.left >= window.innerWidth) return false;
  // Test the middle of the visible portion, including clipping and an
  // unfamiliar overlay. An environment without layout cannot prove it was
  // displayed; leave the letter queued instead of guessing.
  if (typeof document.elementFromPoint !== 'function') return true;
  const x = (Math.max(0, rect.left) + Math.min(window.innerWidth, rect.right)) / 2;
  const y = (Math.max(0, rect.top) + Math.min(window.innerHeight, rect.bottom)) / 2;
  const top = document.elementFromPoint(x, y);
  return !!top && (top === bar || bar.contains(top));
}

let lastCommsShownAt = 0;

function scheduleGarageCommsAutoCycle() {
  stopGarageCommsAutoCycle();
  if (typeof window === 'undefined' || typeof window.setTimeout !== 'function') return;
  if (!isGarageCommsVisible()) return;
  const delayMs = 32000 + Math.floor(Math.random() * 12000);
  commsAutoTimer = window.setTimeout(() => {
    commsAutoTimer = 0;
    if (!isGarageCommsVisible()) return;
    if (STORY_INTRO_OPEN || STORY_CAPSULE_OPEN || STORY_JOURNAL_OPEN || el('picker-visual')?.open) {
      scheduleGarageCommsAutoCycle();
      return;
    }
    renderGarageComms({ forceRandom: true, animated: true });
  }, delayMs);
}

function pickContextualComms() {
  const pack = L();
  const dedFace = pilotArtPath('Human', 'portrait');
  const valentine = canPresentValentineComms() ? getValentineComms(peekPendingValentineComms()) : null;
  if (valentine) return valentine;
  const festive = consumePendingFestiveComms();
  if (festive && CLASS_BY_ID[festive.classId]) {
    const cls = CLASS_BY_ID[festive.classId];
    const speaker = cls.id === 'adventurer'
      ? pack.dedShort
      : (pack.dossiers?.[cls.id]?.callsign || getFestivePilotName(cls.id));
    return {
      key: `festive:${cls.id}:${festive.kind}`,
      classId: cls.id,
      speaker,
      avatar: pilotArtPath(cls.race, 'portrait'),
      text: getFestiveGearQuote(cls.id, festive.kind),
      isContext: true,
    };
  }
  if (lastEvent && pack.contextLines?.[lastEvent]) {
    const ev = lastEvent;
    lastEvent = null;
    return { key: `ctx:${ev}`, classId: 'adventurer', speaker: pack.dedShort, avatar: dedFace, text: pack.contextLines[ev], isContext: true };
  }
  if (!currentComms && totalRecordedRuns() === 0 && totalUnlockedMechs() === 1) {
    return { key: 'ctx:first_entry', classId: 'adventurer', speaker: pack.dedShort, avatar: dedFace, text: pack.contextLines.first_entry, isContext: true };
  }
  return pickRandomBanter();
}

export function renderGarageComms({ forceRandom = false, refreshSame = false, animated = false, newEntry = false } = {}) {
  const bar = el('garage-comms-bar');
  if (!bar) return;
  const pack = L();
  // Contextual radio must not carry a previous account's message into the
  // next profile. The pending letters themselves live in profileStorage.
  if (currentCommsProfile !== PROFILE_PREFIX) {
    currentCommsProfile = PROFILE_PREFIX; currentComms = null; lastCommsShownAt = 0;
  }
  const pendingValentine = canPresentValentineComms() && hasPendingValentineComms();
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
        classId: cid,
        speaker: pack.dossiers?.[cid]?.callsign || cls?.raceName || pack.dedShort,
        text: pack.pilotBanter?.[cid]?.[idx] || pack.dedBanter[0],
      };
    } else if (key.startsWith('valentine:')) {
      currentComms = getValentineComms(key.slice('valentine:'.length)) || currentComms;
    } else if (key.startsWith('festive:')) {
      const [, cid, kind] = key.split(':');
      const cls = CLASS_BY_ID[cid];
      currentComms = {
        ...currentComms,
        classId: cid,
        speaker: cid === 'adventurer' ? pack.dedShort : (pack.dossiers?.[cid]?.callsign || getFestivePilotName(cid)),
        text: getFestiveGearQuote(cid, kind === 'garland' ? 'garland' : 'hat'),
      };
    }
  } else if (forceRandom && !pendingValentine) {
    currentComms = pickRandomBanter();
    lastCommsShownAt = Date.now();
  } else if (!newEntry && currentComms && (Date.now() - lastCommsShownAt) < 25000
      && (currentComms.key?.startsWith('valentine:') || (!lastEvent && !hasPendingFestiveComms() && !pendingValentine))) {
    // Keep the current line steady across quick Garage redraws unless a new
    // story event or an acquired festive item needs its pilot reaction.
  } else {
    currentComms = pickContextualComms();
    lastCommsShownAt = Date.now();
  }
  const avatar = el('garage-comms-avatar');
  const avatarWrap = el('garage-comms-avatar-wrap');
  const speaker = el('garage-comms-speaker');
  const text = el('garage-comms-text');
  const commsCid = currentComms.classId || 'adventurer';
  const isValentine = currentComms.key?.startsWith('valentine:');
  if (avatar && currentComms.avatar) avatar.src = isValentine ? currentComms.avatar : pilotPortraitForFestiveGear(commsCid);
  if (avatarWrap) {
    avatarWrap.dataset.pilotClass = commsCid;
    avatarWrap.dataset.santaHat = !isValentine && hasPilotSantaHat(commsCid) ? '1' : '0';
  }
  if (speaker) speaker.textContent = currentComms.speaker;
  if (text) {
    const entry = currentComms, profile = PROFILE_PREFIX;
    const present = () => {
      // A delayed animation from the previous account must never mark or show
      // its letter in the newly selected profile.
      if (currentComms !== entry || PROFILE_PREFIX !== profile) return;
      text.classList.remove('is-swapping');
      if (isValentine && !canPresentValentineComms()) return;
      text.textContent = entry.text;
      if (isValentine) markValentineCommsPresented(entry.key.slice('valentine:'.length));
    };
    if (animated && typeof window !== 'undefined' && typeof window.setTimeout === 'function') {
      text.classList.add('is-swapping');
      window.setTimeout(present, 150);
    } else present();
  }
  updateJournalBadge();
  scheduleGarageCommsAutoCycle();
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
    portrait.src = pilotPortraitForFestiveGear('adventurer');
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
  // Collision guard: never stack on top of the seasonal / advent modals.
  if (isSeasonalModalOpen() || isAdventModalOpen() || isValentineModalOpen()) return false;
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
  // Collision guard: never stack a story modal on top of the seasonal tree or
  // advent calendar modal (both own the Garage focus).
  if (isSeasonalModalOpen() || isAdventModalOpen() || isValentineModalOpen()) return false;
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
  if (avatar) { avatar.dataset.pilotClass = cls.id; avatar.src = pilotPortraitForFestiveGear(cls.id); }
  if (mechImg) mechImg.src = `miniapp_preview/assets/mech_${cls.id}.webp`;
  if (pilotQuote) pilotQuote.textContent = dossier?.quote || '';
  if (dedAvatar) dedAvatar.src = pilotPortraitForFestiveGear('adventurer');
  if (dedReply) dedReply.textContent = `${pack.dedShort}: ${dossier?.dedReply || ''}`;
  if (okBtn) okBtn.textContent = tx('Принять в ангар', 'storyCapsuleAccept');
}

export function showCapsuleReveal(clsId, { markSeen = true } = {}) {
  const modal = el('story-capsule-modal');
  if (!modal || !CLASS_BY_ID[clsId]) return false;
  // Collision guard: never stack on top of the seasonal / advent modals.
  if (isSeasonalModalOpen() || isAdventModalOpen() || isValentineModalOpen()) return false;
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
  } else renderGarageComms();
}

export function maybeShowCapsuleReveal() {
  if (isSeasonalModalOpen() || isAdventModalOpen() || isValentineModalOpen()) return false;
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
    const unlockedCh = pack.chronicle.filter(c => isChronicleUnlocked(c.id)).length;
    subEl.textContent = tx('Мехопарк: {have}/{total} · Хроника: {ch}/{chTotal}', 'storyJournalProgress', {
      have: totalUnlockedMechs(),
      total: CLASSES.length,
      ch: unlockedCh,
      chTotal: pack.chronicle.length,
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
    const histData = readHistoryDataPure();
    const classStats = histData.classes || {};

    // Compact filing-cabinet stack of all 10 pilots: collapsed entries show
    // thin index strips with peeking portraits; tapping any strip pulls that
    // full dossier card out in place without clipping while keeping the rest
    // of the drawer visible above and below.
    const stack = document.createElement('div');
    stack.className = 'story-dossier-stack';

    for (let idx = 0; idx < CLASSES.length; idx++) {
      const cls = CLASSES[idx];
      const unlocked = isClassUnlocked(cls.id);
      const dossier = pack.dossiers?.[cls.id] || STORY_RU.dossiers[cls.id];
      const mechName = isEn() ? (LOCALE_EN.CLASSES?.[cls.id]?.name || cls.name) : cls.name;
      const lv = classLevelOf(cls.id);
      const row = classStats[cls.id] || {};
      const games = Number(row.games ?? row.runs) || 0;
      const kills = Number(row.kills) || 0;
      const bestScore = Array.isArray(row.best) ? (Number(row.best[0]) || 0) : 0;
      const neurolinkFree = cls.id !== 'adventurer' && lv >= 5;

      if (cls.id === activeDossierId) {
        // Pulled-out full-readability dossier card right inside the stack
        const sheet = document.createElement('article');
        sheet.className = `story-dossier-sheet${unlocked ? ' is-open' : ' is-locked'}`;
        sheet.dataset.dossierId = cls.id;

        const nav = document.createElement('div');
        nav.className = 'story-sheet-nav';

        const fileTag = document.createElement('span');
        fileTag.className = 'story-sheet-file-tag';
        fileTag.textContent = tx('ДЕЛО №{num}', 'storyDossierFileNo', { num: String(idx + 1).padStart(2, '0') });
        nav.appendChild(fileTag);

        const backBtn = document.createElement('button');
        backBtn.type = 'button';
        backBtn.className = 'story-sheet-back';
        backBtn.id = 'story-dossier-back';
        backBtn.textContent = tx('В стопку', 'storyDossierBack');
        backBtn.addEventListener('click', () => {
          activeDossierId = null;
          renderStoryJournal();
        });
        nav.appendChild(backBtn);
        sheet.appendChild(nav);

        const hero = document.createElement('div');
        hero.className = 'story-sheet-hero';
        hero.addEventListener('click', () => {
          activeDossierId = null;
          renderStoryJournal();
        });

        const visuals = document.createElement('div');
        visuals.className = 'story-sheet-visuals';
        const avatarWrap = document.createElement('span');
        avatarWrap.className = 'pilot-hat-host story-sheet-avatar-wrap';
        avatarWrap.dataset.pilotClass = cls.id;
        avatarWrap.dataset.santaHat = unlocked && hasPilotSantaHat(cls.id) ? '1' : '0';
        const pImg = document.createElement('img');
        pImg.className = 'story-sheet-avatar';
        pImg.src = pilotPortraitForFestiveGear(cls.id);
        pImg.alt = unlocked ? (dossier?.callsign || cls.raceName) : '';
        pImg.decoding = 'async';
        avatarWrap.appendChild(pImg);
        visuals.appendChild(avatarWrap);

        const mImg = document.createElement('img');
        mImg.className = 'story-sheet-mech';
        mImg.src = `miniapp_preview/assets/mech_${cls.id}.webp`;
        mImg.alt = mechName;
        mImg.decoding = 'async';
        visuals.appendChild(mImg);
        hero.appendChild(visuals);

        const titleBox = document.createElement('div');
        titleBox.className = 'story-sheet-title';
        const h4 = document.createElement('h4');
        h4.textContent = unlocked
          ? `${dossier?.callsign || cls.raceName} · ${mechName}`
          : `${mechName} · ${tx('В стазисе', 'storyDossierMissingShort')}`;
        const badgeRow = document.createElement('div');
        badgeRow.className = 'story-dossier-pills';
        const lvPill = document.createElement('span');
        if (unlocked) {
          lvPill.className = `story-dossier-pill${neurolinkFree ? ' is-gold' : ''}`;
          lvPill.textContent = cls.id === 'adventurer'
            ? tx('База', 'storyDossierBase')
            : neurolinkFree
              ? tx('★ Ур. {lv} · Нейролинк', 'storyDossierLvFree', { lv })
              : tx('Ур. {lv}', 'storyDossierLv', { lv });
        } else {
          lvPill.className = 'story-dossier-pill is-locked';
          lvPill.textContent = tx('Стазис-капсула потеряна', 'storyDossierMissing');
        }
        badgeRow.appendChild(lvPill);
        if (unlocked && games > 0) {
          const runPill = document.createElement('span');
          runPill.className = 'story-dossier-pill';
          runPill.textContent = tx('⚔ {n}', 'storyDossierRunsShort', { n: games });
          badgeRow.appendChild(runPill);
        }
        if (unlocked && bestScore > 0) {
          const bestPill = document.createElement('span');
          bestPill.className = 'story-dossier-pill is-best';
          bestPill.textContent = `🏆 ${bestScore}`;
          badgeRow.appendChild(bestPill);
        }
        titleBox.append(h4, badgeRow);
        hero.appendChild(titleBox);
        sheet.appendChild(hero);

        if (unlocked) {
          const statsStrip = document.createElement('div');
          statsStrip.className = 'story-sheet-stats';
          const makeStat = (label, value, accent = '') => {
            const cell = document.createElement('div');
            cell.className = `story-sheet-stat${accent ? ` ${accent}` : ''}`;
            cell.innerHTML = `<span>${label}</span><b>${value}</b>`;
            return cell;
          };
          statsStrip.append(
            makeStat(tx('Вылазки', 'storyDossierStatRuns'), String(games)),
            makeStat(tx('Рекорд', 'storyDossierStatBest'), bestScore > 0 ? String(bestScore) : '—', bestScore > 0 ? 'is-best' : ''),
            makeStat(tx('Фраги', 'storyDossierStatKills'), String(kills)),
          );
          sheet.appendChild(statsStrip);
        }

        const info = document.createElement('div');
        info.className = 'story-sheet-body';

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

        if (unlocked && dossier?.dedReply) {
          const ded = document.createElement('div');
          ded.className = 'story-dossier-ded';
          const dedLbl = document.createElement('strong');
          dedLbl.textContent = `${tx('Дед:', 'storyDossierDedLabel')} `;
          ded.appendChild(dedLbl);
          ded.appendChild(document.createTextNode(dossier.dedReply));
          info.appendChild(ded);
        }

        if (unlocked && (hasPilotSantaHat(cls.id) || hasMechCardGarland(cls.id))) {
          const fest = document.createElement('div');
          fest.className = 'story-sheet-festive';
          const fHead = document.createElement('strong');
          fHead.textContent = `🎅 ${tx('Праздничная пометка', 'storyDossierFestiveNote')}`;
          fest.appendChild(fHead);
          if (hasPilotSantaHat(cls.id)) {
            const p = document.createElement('p');
            p.textContent = `🎅 «${getFestiveGearQuote(cls.id, 'hat')}»`;
            fest.appendChild(p);
          }
          if (hasMechCardGarland(cls.id)) {
            const p = document.createElement('p');
            p.textContent = `✨ «${getFestiveGearQuote(cls.id, 'garland')}»`;
            fest.appendChild(p);
          }
          info.appendChild(fest);
        }

        if (unlocked) {
          const meta = document.createElement('div');
          meta.className = 'story-dossier-meta';
          const linkStatus = cls.id === 'adventurer'
            ? tx('Калибровка не требуется', 'storyDossierNoCalib')
            : neurolinkFree
              ? tx('Нейролинк отвязан', 'storyDossierLinkOpen')
              : tx('Нейролинк: Ур. {lv}/5', 'storyDossierLinkProg', { lv });
          meta.textContent = tx('Вылазок: {games} · Фрагов: {kills} · {link}', 'storyDossierMetaLine', {
            games,
            kills,
            link: linkStatus,
          });
          info.appendChild(meta);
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

        sheet.appendChild(info);
        stack.appendChild(sheet);
      } else {
        // Compact filing-cabinet index strip (peeking portrait + single clean title line)
        const card = document.createElement('button');
        card.type = 'button';
        card.className = `story-dossier-card${unlocked ? ' is-open' : ' is-locked'}`;
        card.dataset.dossierId = cls.id;

        const img = document.createElement('img');
        img.className = 'story-dossier-avatar';
        img.dataset.pilotClass = cls.id;
        img.src = pilotPortraitForFestiveGear(cls.id);
        img.alt = unlocked ? (dossier?.callsign || cls.raceName) : '';
        img.decoding = 'async';
        card.appendChild(img);

        const head = document.createElement('div');
        head.className = 'story-dossier-head';

        const h4 = document.createElement('h4');
        h4.textContent = unlocked
          ? `${dossier?.callsign || cls.raceName} · ${mechName}`
          : `${mechName} · ${tx('В стазисе', 'storyDossierMissingShort')}`;
        head.appendChild(h4);
        card.appendChild(head);

        card.addEventListener('click', () => {
          activeDossierId = cls.id;
          renderStoryJournal();
          const pulled = body.querySelector(`.story-dossier-sheet[data-dossier-id="${cls.id}"]`);
          if (pulled && typeof pulled.scrollIntoView === 'function') {
            const doScroll = () => {
              try { pulled.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (e) {}
            };
            if (typeof requestAnimationFrame === 'function') requestAnimationFrame(doScroll);
            else doScroll();
          }
        });
        stack.appendChild(card);
      }
    }

    body.appendChild(stack);
  }
}

export function openStoryJournal(tab = 'chronicle') {
  // Collision guard: never stack on top of the seasonal / advent modals.
  if (isSeasonalModalOpen() || isAdventModalOpen() || isValentineModalOpen()) return false;
  const modal = el('story-journal-modal');
  if (!modal) return false;
  journalTab = tab === 'dossiers' ? 'dossiers' : 'chronicle';
  activeDossierId = null;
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
  activeDossierId = null;
  const modal = el('story-journal-modal');
  if (modal) { modal.classList.remove('show'); modal.hidden = true; }
  updateJournalBadge();
  renderGarageComms();
}

export function refreshStoryUiForLanguage() {
  renderGarageComms({ refreshSame: true });
  updateRegionLoreUi(RAID_REGION);
  if (STORY_INTRO_OPEN) renderStoryIntroStep();
  if (STORY_CAPSULE_OPEN && activeCapsuleClsId) renderCapsuleModal(activeCapsuleClsId);
  if (STORY_JOURNAL_OPEN) renderStoryJournal();
}

export function initStoryLore() {
  el('garage-journal-btn')?.addEventListener('click', () => { openStoryJournal('chronicle'); });
  let commsScrollFrame = 0;
  el('picker-card')?.addEventListener('scroll', () => {
    if (commsScrollFrame || !hasPendingValentineComms() || !canPresentValentineComms()) return;
    commsScrollFrame = window.requestAnimationFrame(() => { commsScrollFrame = 0; renderGarageComms(); });
  }, { passive: true, capture: true });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') stopGarageCommsAutoCycle();
    else { renderGarageComms({ newEntry: true }); scheduleGarageCommsAutoCycle(); }
  });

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

  el('story-tab-chronicle')?.addEventListener('click', () => { journalTab = 'chronicle'; activeDossierId = null; renderStoryJournal(); });
  el('story-tab-dossiers')?.addEventListener('click', () => { journalTab = 'dossiers'; activeDossierId = null; renderStoryJournal(); });
  el('story-journal-close')?.addEventListener('click', () => { closeStoryJournal(); });
  el('story-journal-x')?.addEventListener('click', () => { closeStoryJournal(); });
  el('story-journal-modal')?.addEventListener('click', event => {
    if (event.target === el('story-journal-modal')) closeStoryJournal();
  });
  el('story-journal-modal')?.addEventListener('keydown', event => {
    if (!STORY_JOURNAL_OPEN) return;
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation();
      if (journalTab === 'dossiers' && activeDossierId) {
        activeDossierId = null;
        renderStoryJournal();
      } else {
        closeStoryJournal();
      }
    }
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
