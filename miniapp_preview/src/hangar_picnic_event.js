import { isClassUnlocked, CLASS_BY_ID, pilotArtPath, raidPortrait } from './config_data.js';
// Hangar Picnic event module (annual cycles), built from the
// event_template skeleton (spring/valentine precedent). Scene art comes
// from the lazy hangar_picnic pack; the module never blocks on it (§19.7).
// Copy, rename hangar_picnic, fill the catalog. Structure mirrors the shipped
// spring/valentine runtimes so every surface lands in its usual place;
// the placement map lives in HANGAR_PICNIC_DOM below and in README.md
// («Карта размещения блоков»). Non-negotiables baked in (playbook §19):
//  - calendar gates on BOTH ends (sleep before START, closed after END),
//    resolved per cycle year by date — no hardcoded year anywhere;
//  - progress in per-year buckets; post-season (trail archive, souvenir
//    pick) anchored to the last FINISHED cycle, pickable until the next
//    event starts (owner decision 2026-12-24);
//  - banner/rows/modal/drop refuse outside the window even with an
//    active save; saves sleep, nothing is deleted;
//  - souvenir choice works WITHOUT the pack loaded (§19.7), the window
//    never opens empty or after settlement (§19.9);
//  - archived trails are enforced in the wardrobe (usable-only list,
//    equip guard, active/combat views) — wire the hooks in
//    init_onboarding.js, see README «Регистрация» step 6;
//  - retire record is season-scoped: last year's record never closes
//    this year's event (fix of 2026-12-24, tree precedent);
//  - dev seeding sets EXACTLY N and only inside the pack window (§19.11).
import { PROFILE_PREFIX, profileStorage } from './profile_visuals.js';
import { isEn } from './i18n.js';
import { COSMETIC_TRAILS, equipCosmetic, readCosmeticsState, unlockCosmeticId } from './advent_cosmetics.js';
import {
  HANGAR_PICNIC_ARTIFACT_ID, HANGAR_PICNIC_ITEMS as PICNIC_CATALOG,
  HANGAR_PICNIC_DOWNLOAD_AT, HANGAR_PICNIC_START_AT, HANGAR_PICNIC_PROGRESS_KEY, HANGAR_PICNIC_SUN_ID, HANGAR_PICNIC_TRAIL_IDS,
  isHangarPicnicNotStarted, isHangarPicnicOver, mergeHangarPicnicProgress,
  mayRequestHangarPicnicPack, readHangarPicnicProgress, recordHangarPicnicTrailSouvenir,
  hangarPicnicBucket, hangarPicnicCalendar,
  hangarPicnicCycleYearAt, hangarPicnicDates, hangarPicnicFinishedCycleYearAt,
  hangarPicnicSouvenirCycleYearAt,
} from '../holiday_foundation/hangar_picnic.mjs';
import {
  ensureHangarPicnicPack, getHangarPicnicAssetUrl, getHangarPicnicPackStatus,
  initHangarPicnicPackLoader, isHangarPicnicDevelopmentPreview,
} from './hangar_picnic_pack.mjs';
import { isDevToolsEnabled, raidNowMs } from './dev_clock.js';

const cycleYear = (nowMs = raidNowMs()) => hangarPicnicCycleYearAt(nowMs);
const finishedCycleYearAt = nowMs => hangarPicnicFinishedCycleYearAt(nowMs);
const souvenirCycleYearAt = (nowMs = raidNowMs()) => hangarPicnicSouvenirCycleYearAt(nowMs);

// --- DOM placement map (single source; README mirrors this table) ----------
// Garage hosts live in raid_magitech.html inside .picker-main, in this
// order: scene decor (right after the snow canvas) ... comms bar,
// tree banner host, YOUR row + pending row, then .picker-grid. Modals
// live at the end of <body> before the bundle <script>, each its own
// overlay div (spring precedent) sharing the card shell CSS.
export const HANGAR_PICNIC_DOM = Object.freeze({
  scene: 'garage-hangar-picnic-scene',          // absolute decor layer, z under content
  row: 'hangar-picnic-garage-row',              // in-flow garage row (button + music)
  button: 'hangar-picnic-garage-button',        // opens the main modal
  label: 'hangar-picnic-garage-label',
  progress: 'hangar-picnic-garage-progress',    // "n/max" meta line inside the button
  musicButton: 'hangar-picnic-music-btn',
  musicArt: 'hangar-picnic-music-art',
  modal: 'hangar-picnic-modal',                 // main event window
  modalTitle: 'hangar-picnic-modal-title',
  modalClose: 'hangar-picnic-close',
  tabs: 'hangar-picnic-tabs',
  body: 'garage-hangar-picnic-banner',          // NOTE: shipped modules reuse this id for the modal body
  finalModal: 'hangar-picnic-final-modal',
  finalTitle: 'hangar-picnic-final-title',
  finalBody: 'hangar-picnic-final-body',
  finalClose: 'hangar-picnic-final-close',
  souvenirModal: 'hangar-picnic-souvenir-modal',
  souvenirTitle: 'hangar-picnic-souvenir-title',
  souvenirBody: 'hangar-picnic-souvenir-body',
  souvenirClose: 'hangar-picnic-souvenir-close',
  // Optional extra overlays (spring capsule/surprise precedent): separate
  // .hangar-picnic-modal shells, one per dialog kind. Add ids here as used.
});

function text(ru, en) { return isEn() ? en : ru; }
function el(id) { return typeof document === 'undefined' ? null : document.getElementById(id); }

// --- catalog ------------------
export const HANGAR_PICNIC_ITEMS = PICNIC_CATALOG;
export const HANGAR_PICNIC_ITEM_IDS = Object.freeze(HANGAR_PICNIC_ITEMS.map(item => item.id));

// Trail rewards: threshold on the main counter, claimed from the card.
// ids MUST exist in COSMETIC_TRAILS and in HANGAR_PICNIC_TRAIL_IDS (foundation).
export const HANGAR_PICNIC_TRAIL_REWARDS = Object.freeze([
  { id: 'trail_picnic_smoke', metric: 'items', threshold: 5, titleRu: 'Дымок', titleEn: 'Smoke Wisp' },
  { id: 'trail_picnic_hangar', metric: 'items', threshold: 15, titleRu: 'Пикник в ангаре', titleEn: 'Picnic in the Hangar' },
  { id: 'trail_picnic_sun', metric: 'secondary', threshold: 5, titleRu: 'У искусственного солнца', titleEn: 'By the Artificial Sun' },
]);

// Stable keys follow monster type and pilot class, independent of language.
const picnicPages = [
  {"id": "recipe_2", "icon": "🌵", "ru": ["Колючка", "Колючий шашлык", "Раньше я накалывал мясо на шампуры. Потом подумал: а на кой чёрт мне посредники? Теперь нанизываю мясо прямо на себя. Гости довольны, только переворачивают меня вилкой, скоты."], "en": ["Spiky", "Prickly Kebabs", "I used to put the meat on skewers. Then I thought, why the hell do I need a middleman? Now I stick it straight onto my spikes. The guests love it. They turn me over with a fork, though. Bastards."]},
  {"id": "recipe_3", "icon": "🪙", "ru": ["Золотой", "Шашлык с молотка", "Однажды друзья скинулись мне на шашлык и попросили купить всё необходимое для хорошего отдыха. Купил билет на море. Отдохнул великолепно."], "en": ["Golden", "All-Inclusive", "My friends pooled their barbecue money and told me to get everything I’d need for a nice, relaxing weekend. Bought a ticket to the coast. Had a lovely time."]},
  {"id": "recipe_4", "icon": "💊", "ru": ["Знахарь", "Лечебный шашлык", "Каждый раз, когда вижу, как из мяса на угли капает сок, инстинктивно оказываю первую помощь. Уже четвёртый час жарю один и тот же кусок. Состояние стабильное."], "en": ["Healer", "Kebab Clinic", "Every time I see the juices dripping onto the coals, my first instinct is to administer first aid. I’ve been grilling the same piece of pork for nearly four hours now. Condition stable."]},
  {"id": "recipe_5", "icon": "👀", "ru": ["Невидимый", "Долгожданный гость", "Вчера впервые позвали на шашлыки. Два часа жарил мясо, нарезал овощи, накрывал на стол. А потом услышал, как кто-то сказал: «Хорошо, что этот мудак не пришёл»."], "en": ["Invisible", "Guest of Honor", "Got invited to my first barbecue yesterday. Spent two hours grilling meat, chopping vegetables, setting the table. Then I heard somebody say, “Thank God that asshole didn’t show up.”"]},
  {"id": "recipe_6", "icon": "🧴", "ru": ["Кислотный", "Кислый шашлык", "Делаю шашлык настолько нежным, что он буквально растворяется во рту. Вместе с зубами. Знахарь потом полвечера восстанавливает гостям челюсти и матерится на латыни."], "en": ["Acidic", "Melt-in-Your-Mouth Pork", "I get the meat so tender it literally dissolves in your mouth. Along with your teeth. Healer spends half the evening rebuilding everyone’s jaws and swearing in Latin."]},
  {"id": "recipe_7", "icon": "🌋", "ru": ["Огненный", "Всеобщая прожарка", "Всегда перед жаркой спрашиваю гостей, кто какую прожарку предпочитает. Все старательно объясняют, спорят, показывают фотографии. Обожаю эту часть вечера, когда у них ещё есть брови."], "en": ["Flaming", "Everybody Gets Roasted", "Before I light the grill, I always ask everyone how they like their meat done. They go into detail, argue, show me pictures. I love this part of the evening, while they’ve still got eyebrows."]},
  {"id": "recipe_8", "icon": "❄️", "ru": ["Стужа", "Замороженный шашлык", "На каждом пикнике меня просят подержать пиво. Ни разу за десять лет никто не поинтересовался, умею ли я вообще готовить шашлык. А я, между прочим, не умею."], "en": ["Freezing", "On Ice", "Every picnic, somebody asks me to hold the beer. In ten years, not one of them has ever thought to ask if I can grill. Which, for the record, I can’t."]},
  {"id": "recipe_9", "icon": "☠️", "ru": ["Отравленный", "Шашлык с ядом вместо соли", "Знахарь посоветовал мне перед подачей попробовать собственный шашлык. Попробовал. Вкусно. Вот уже третий день лежим с ним в одной палате и выясняем, кто из нас больший идиот."], "en": ["Poisonous", "Season to Taste", "Healer suggested I try my own cooking before serving it. So I did. Delicious. It’s our third day sharing a hospital room and we still can’t agree which of us is the bigger idiot."]},
  {"id": "recipe_10", "icon": "💣", "ru": ["Подрывник", "Шашлык с одним шансом", "Купил книжку «Сто способов приготовления шашлыка». Дочитал до фразы «Для начала необходимо развести небольшой огонь». Закрыл. Не люблю, когда творчество начинается с ограничений."], "en": ["Bomber", "One Shot", "Bought a book called A Hundred Ways to Grill. Got as far as “First, build a small fire.” Closed it. I hate it when the creative process starts with restrictions."]},
  {"id": "recipe_11", "icon": "👁️", "ru": ["Наблюдатель", "Шашлык под надзором", "За вечер Невидимый стащил с мангала четырнадцать кусков свинины, три куриных крылышка и половину лаваша. Я ничего не сказал. Мне интересно, когда он сам догадается, что я его вижу."], "en": ["Overseer", "Under Supervision", "Over the course of the evening, Invisible swiped fourteen pieces of pork, three chicken wings and half a flatbread. I kept quiet. I want to see how long it takes him to figure out I can see him."]},
  {"id": "recipe_12", "icon": "🧪", "ru": ["Едкий", "Конструктивная критика", "Для маринада беру лук, соль, перец и немного конструктивной критики. Через полчаса мясо становится мягче, лук пускает сок, а повар уходит в лес подумать о своей жизни."], "en": ["Corrosive", "Constructive Criticism", "For the marinade, I use onions, salt, pepper and a little constructive criticism. Give it half an hour. The meat softens, the onions release their juices and the cook goes off into the woods to think about his life."]},
  {"id": "recipe_13", "icon": "🧾", "ru": ["Вор", "Краденый шашлык", "Для приготовления шашлыка нам понадобятся: два килограмма свинины, репчатый лук, соль, перец и компания, которая всё это принесла. На прошлом пикнике Наблюдатель так увлёкся подсчётом украденных Невидимым крылышек, что я даже складные стулья забрал."], "en": ["Thief", "Hot Goods", "You’ll need two kilos of pork, an onion, salt, pepper and a group of friends who brought all of the above. Last picnic, Overseer got so caught up counting the wings Invisible stole, I even made off with the folding chairs."]},
  {"id": "recipe_14", "icon": "🎲", "ru": ["Хаотический", "Кавардак", "Взял свиную шею, нарезал крупными кубиками, добавил лук, соль, перец, немного кориандра. Оставил мариноваться на ночь. Утром получился торт «Наполеон». Второй раз за неделю."], "en": ["Chaotic", "Mixed Grill", "Cubed a pork neck, added onions, salt, pepper and a pinch of coriander. Left it to marinate overnight. Woke up to a twelve-layer Napoleon cake. Second time this week."]},
  {"id": "recipe_15", "icon": "🚫✨", "ru": ["Антимаг", "Шашлык без магии", "Купил приправу «Волшебная смесь для шашлыка». В моих руках пакет оказался пустым, в руках Хаотического — полным. Решили готовить вместе. Впервые у него получился нормальный шашлык. Расстроился ужасно. Гости уже купили свечки для «Наполеона»."], "en": ["Antimage", "No Magic Required", "Bought some Magic BBQ Seasoning. In my hands the packet was empty. In Chaotic’s, it was full. We decided to cook together. For the first time in his life, he got perfectly normal kebabs. Poor guy was devastated. His guests had already bought candles for the Napoleon cake."]},
  {"id": "recipe_16", "icon": "🗡️", "ru": ["Ассасин", "Шашлык без свидетелей", "Никогда не оставляю после себя следов. Тщательно собираю угли, вытираю шампуры, уничтожаю отпечатки пальцев, закапываю остатки еды. Экологи уже третий год подряд признают меня туристом года."], "en": ["Assassin", "No Witnesses", "I never leave a trace. I collect every last coal, wipe down the skewers, remove all fingerprints and bury the scraps. The local conservation society just named me Camper of the Year for the third year running."]},
  {"id": "recipe_17", "icon": "🪞", "ru": ["Двойник", "Один в один", "В детстве мама всегда говорила, что у каждого повара должен быть свой неповторимый фирменный рецепт. До сих пор считаю, что это было довольно жестоко с её стороны."], "en": ["Doppelganger", "One of a Kind", "When I was little, Mum used to say every good cook should have a signature dish that absolutely nobody else could copy. I still think that was pretty cruel of her."]},
  {"id": "recipe_18", "icon": "⚗️", "ru": ["Алхимик", "Из свинца в золото", "Наконец-то нашёл философский камень. Согласно древним трактатам, он способен превращать неблагородные металлы в золото и даровать вечную жизнь. Пока придавил им мясо в маринаде."], "en": ["Alchemist", "Lead into Gold", "Finally found the philosopher’s stone. According to the ancient texts, it can turn base metals into gold and grant eternal life. For now I’m using it to keep the pork submerged in the marinade."]},
  {"id": "recipe_19", "icon": "🫰", "ru": ["Нестабильный", "Пять секунд", "Друзья попросили меня щёлкнуть их на память возле мангала. Я переспросил, уверены ли они. Переспросил ещё раз. Ну а что я должен был подумать? Фотоаппарата у меня нет."], "en": ["Unstable", "Five Seconds", "My friends lined up by the grill and asked me for a quick snap. I asked if they were sure. Then I asked again. Look, what was I supposed to think? I don’t own a camera."]},
  {"id": "recipe_20", "icon": "🧛", "ru": ["Вампир", "Почти кровь", "Каждый год одно и то же. В общем чате пишут: «Завтра в полдень собираемся на шашлыки, маринуем в чесночном соусе, берите с собой осиновые шампуры». Ребят, можно же просто сказать, что я вам не нравлюсь."], "en": ["Vampire", "Almost Blood", "Same thing in the group chat every year. “Barbecue tomorrow at high noon! We’re doing garlic marinade. Bring your own sharpened wooden stakes.” Guys, you could just say you don’t like me."]},
  {"id": "recipe_21", "icon": "😤", "ru": ["Мстительный", "Шашлык «Месть»", "В прошлом году на шашлыках Вор украл у меня складной стул. В этом году я подарил ему новый. Красивый, дорогой, с подлокотниками и подстаканником. Одну гайку ношу с собой."], "en": ["Vengeful", "Revenge, Served Seated", "Last year Thief stole my folding chair at the barbecue. This year I gave him a new one. Beautiful thing. Expensive, too. Armrests, cup holder, the works. I keep one of the nuts in my pocket."]},
  {"id": "recipe_22", "icon": "💥", "ru": ["Хруст", "Без задних ног", "На прошлом пикнике случайно наступил на складной стул Вора. Мстительный молча смотрел на обломки, потом достал из кармана какую-то гайку, швырнул её в кусты и ушёл в лес."], "en": ["Trampler", "Not a Leg to Stand On", "Accidentally stepped on Thief’s folding chair at the last picnic. Vengeful stared at the wreckage in silence, pulled a little metal nut out of his pocket, flung it into the bushes and walked off into the woods."]},
  {"id": "recipe_23", "icon": "🧼", "ru": ["Скользкий", "Фигурное катание", "Нанизывать мясо на шампуры мне помогает вся компания. Двое держат мясо, один держит шампур, четверо держат меня. Рекорд — восемь кусков за вечер и всего одна госпитализация."], "en": ["Slithering", "Figure Skating", "The whole gang helps me thread the kebabs. Two hold the meat, one holds the skewer, four hold me. Our record is eight chunks in one evening with just one trip to the hospital."]},
  {"id": "recipe_24", "icon": "🐺", "ru": ["Альфа", "Арт-директор", "Сказала Огненному разжечь угли, Стуже охладить напитки, а Ассасину нарезать мясо. Все трое послали меня нахрен. Переставила двух рядовых местами. Немного полегчало."], "en": ["Alpha", "Art Director", "Told Flaming to light the coals, Freezing to chill the drinks and Assassin to cut the meat. All three told me to piss off. Swapped two grunts around. Felt a bit better."]},
  {"id": "recipe_25", "icon": "🧲", "ru": ["Магнитный", "Групповой переворот", "Меня попросили отойти от мангала на безопасное расстояние. Я отошёл. За мной последовали мангал, двенадцать шампуров и Мстительный, который обеими руками держался за какую-то гайку и орал, что он целый год этого ждал."], "en": ["Magnetic", "Group Hug", "They asked me to move a safe distance away from the grill. I did. Following close behind were the grill, twelve skewers and Vengeful, clinging to a little metal nut with both hands and screaming that he’d waited a whole year for this."]},
  {"id": "recipe_26", "icon": "💪", "ru": ["Брутал", "В лоб", "На пикнике попросили подбросить дров. Я подбросил. Потом попросили подбросить углей. Я подбросил. А вот когда один из рядовых попросил подбросить его до дома, остальные почему-то начали отговаривать."], "en": ["Brute", "Up and Away", "At the picnic they asked me to toss some wood on the fire. I did. Then they asked me to toss on some charcoal. I did. But when one of the grunts asked me to give him a lift home, everyone started trying to talk him out of it."]},
  {"id": "recipe_27", "icon": "🛡️", "ru": ["Панцирник", "С головы до ног в броне", "В детстве мама заставляла меня надевать фартук, когда я помогал ей готовить. Сорок килограммов закалённой стали, усиленные наплечники, двойная нагрудная пластина. И фартук с клубничками, чтобы не заляпался."], "en": ["Shellback", "Armored Head to Toe", "When I was little, Mum always made me wear an apron to help her cook. Forty kilos of hardened steel, reinforced shoulder guards, double chest plate. And a little strawberry-print apron so I wouldn’t get anything on it."]},
  {"id": "recipe_28", "icon": "👄", "ru": ["Пожиратель", "Ровно в секунду", "У каждого в компании есть тот самый «пожиратель шашлыка». Он не маринует мясо, не разжигает угли и не машет картонкой, но обладает магическим даром материализоваться ровно в ту секунду, когда первый шампур снимают с мангала."], "en": ["Devourer", "Right on Cue", "Every group has a Devourer. Never marinates the meat, never lights the coals, never fans the flames with a scrap of cardboard. Yet somehow he can materialize the very instant the first skewer comes off the grill."]},
  {"id": "recipe_29", "icon": "⚒️", "ru": ["Бронелом", "Обычный рецепт", "— Рецепт секретный?\n— Нет, обычный: шея, лук, соль и немного обеднённого урана, чтобы точно броню брал."], "en": ["Armorbreaker", "Nothing Fancy", "“Secret recipe?”\n“Nah, just pork neck, onions, salt and a pinch of depleted uranium. Gets through the armor every time.”"]},
  {"id": "recipe_30", "icon": "🎈", "ru": ["Бурдюк", "Бригада", "Предлагаю выпить за нашу бригаду! Мы с первого класса вместе, и за всё, что мы делаем, отвечаем тоже вместе. Хотя, если верить боевой статистике, пока отвечаю только я."], "en": ["Meat Shield", "The Crew", "Here’s to the crew! We’ve been together since first grade. Whatever we do, we take the hit together. Although, going by the combat stats, so far I’m the only one taking any hits."]},
  {"id": "recipe_31", "icon": "👟", "ru": ["Бегун", "Скорость 12, уклон 6", "Установил на беговой дорожке скорость 12, уклон 6. Вместо подстаканника приварил мангал. Врач категорически запретил мне есть после тренировки. Четвёртые сутки не заканчиваю тренировку."], "en": ["Fleeing", "Speed 12, Incline 6", "Set the treadmill to speed 12, incline 6. Welded a grill where the cup holder used to be. Doctor’s orders: absolutely no eating after a workout. I’m on day four of this one."]},
  {"id": "recipe_32", "icon": "⚰️", "ru": ["Лич", "Кислое воскресение", "Сбрызгивал угли разведённым уксусом и случайно залил открытый филактерий. Шашлык получился с приятной кислинкой. Я тоже. Вот уже триста лет воскресаю с изжогой."], "en": ["Lich", "Acid Reflux, Eternal", "I was sprinkling diluted vinegar over the coals and splashed some into my open phylactery. The pork came back with a nice tang. So did I. Three hundred years now, and every time I rise from the dead I get heartburn."]},
  {"id": "tale_adventurer", "icon": "🫖", "ru": ["Наёмник (Дед)", "Последний нормальный день", "Знаете, что самое обидное в конце света? Накануне я замариновал пять кило отличной свиной шеи. Лук кольцами, перчик, минералочка — всё как положено. А утром этот ваш Щелчок.\n— И что, мясо пропало?\n— Мясо-то я пожарил. А вот те, кто обещал скинуться, до сих пор по мирам разбросаны."], "en": ["Mercenary (Old Man)", "The Last Normal Day", "You know what really gets me about the end of the world? The night before, I’d put five kilos of prime pork neck in to marinate. Onion rings, cracked pepper, sparkling water. Did it all proper. Next morning, along comes your bloody Snap.\n“What, did the meat go bad?”\n“Oh, I grilled it all right. But the guys who said they’d chip in are still scattered across half a dozen worlds.”"]},
  {"id": "tale_barbarian", "icon": "🪓", "ru": ["Штурмовик", "Нашёл применение", "Все говорят, что я щиты не люблю. Враньё. Вот у меня на одном плов прекрасно получается, на втором я мясо отбиваю, третьим угли раздуваю. А тот, что с усиленными краями, вообще незаменим.\n— Для чего?\n— С горки кататься."], "en": ["Assault", "Put to Good Use", "Everybody says I hate shields. Rubbish. One makes a lovely pilaf, I pound meat on another and I fan the coals with a third. And the one with the reinforced rim? Couldn’t live without it.\n“What do you use it for?”\n“Sledding.”"]},
  {"id": "tale_mage", "icon": "🔮", "ru": ["Тактик", "Случайность", "Вероятность встретить подходящего мужчину после Щелчка я оцениваю в 0,0037 процента. Вероятность того, что он окажется свободен, умеет готовить и согласится жить в ангаре, ещё ниже.\n— А чего тогда накрасилась?\n— Дед, низкая вероятность не означает нулевую."], "en": ["Tactician", "Against the Odds", "I put the odds of meeting a suitable man after the Snap at 0.0037 percent. The odds of him being single, knowing how to cook and agreeing to live in a hangar are lower still.\n“So why’d you put makeup on?”\n“Old Man, a low probability is not the same as zero.”"]},
  {"id": "tale_ranger", "icon": "🏹", "ru": ["Биохимик", "Вегетарианцы", "Однажды за шашлыками у нас зашёл спор, имеют ли растения чувства. Я объяснила, что растения реагируют на повреждения, передают друг другу сигналы об опасности и способны распознавать угрозу.\nШтурмовик минут пять молча смотрел на свою тарелку.\nПотом вытащил из салата последний помидор и сказал: «Беги. Расскажи остальным»."], "en": ["Biochemist", "Vegetarians", "We got into a debate over dinner about whether plants have feelings. I explained that plants respond to injury, warn each other of danger and can recognize threats.\nAssault sat staring at his plate for a good five minutes.\nThen he picked the last cherry tomato out of his salad and said, “Run. Tell the others.”"]},
  {"id": "tale_rogue", "icon": "🗡️", "ru": ["Снабженец", "Скидка", "Однажды купила на пикник сорок килограммов мяса по цене тридцати. Дед целый вечер объяснял мне, что нас всего десять человек и столько мы не съедим.\nНа следующий день продала ему оставшиеся двадцать по рыночной цене.\nТеперь он тоже считает, что покупка была выгодной. Просто не сразу понял, для кого."], "en": ["Quartermaster", "Bulk Discount", "Once I got forty kilos of meat for the price of thirty. Old Man spent the whole evening explaining that there were only ten of us and we’d never eat it all.\nNext day I sold him the leftover twenty at full price.\nNow he agrees it was a great deal. Just took him a while to work out who got the deal."]},
  {"id": "tale_paladin", "icon": "🛡️", "ru": ["Термит", "Чистая работа", "Дед попросил меня после пикника убрать за собой так, чтобы никто не догадался, что мы здесь были.\nЧерез неделю вернулись на то же место.\n— Термит, а где озеро?\n— Дед, ты сейчас хвалишь или претензии предъявляешь?"], "en": ["Thermite", "Clean Sweep", "After a picnic, Old Man asked me to clean up so well nobody would ever know we’d been there.\nA week later we went back to the same spot.\n“Thermite, where’s the lake?”\n“Old Man, is that a compliment or a complaint?”"]},
  {"id": "tale_priest", "icon": "✨", "ru": ["Выживальщик", "Аптечка", "Однажды я забыл взять на шашлыки аптечку. Честно признаюсь, запаниковал. Сердце заколотилось, руки затряслись, в глазах потемнело.\nХорошо, что во второй аптечке было успокоительное."], "en": ["Survivalist", "First Aid", "Once I went to a barbecue and forgot my first aid kit. I’ll admit it, I panicked. Heart pounding, hands shaking, vision going dark.\nThank goodness I had something for anxiety in my second first aid kit."]},
  {"id": "tale_raider", "icon": "🏴", "ru": ["Бронник", "Женская логика", "Снабженец как-то спросила, зачем мне десять комплектов брони, если одновременно я могу носить только один.\nЯ спросила, зачем ей двенадцать одинаковых чёрных сумочек.\nОказалось, они совершенно разные.\nВот и у меня тоже."], "en": ["Armorer", "A Woman’s Logic", "Quartermaster once asked why I needed ten suits of armor when I could only wear one at a time.\nI asked why she needed twelve identical black handbags.\nTurns out they’re all completely different.\nSo are mine."]},
  {"id": "tale_warrior", "icon": "⚔️", "ru": ["Проломщик", "Безопасное место", "Однажды во время пикника на нас обрушилась крыша старого навеса. Я даже не заметил. Сижу, ем шашлык, разговариваю, рассказываю анекдоты.\nМинут через двадцать решил встать за добавкой.\nНикогда ещё столько людей одновременно не просили меня остаться за столом."], "en": ["Breacher", "Safe as Houses", "We were having a picnic once when the roof of the old shelter came down on us. I didn’t even notice. Just sat there eating kebabs, chatting, cracking jokes.\nAbout twenty minutes later I went to get up for seconds.\nNever had so many people beg me to stay right where I was."]},
  {"id": "tale_assassin", "icon": "🗡️", "ru": ["Перехватчик", "Последний кусочек", "Есть у меня одна дурная привычка — вечно оставлять совсем чуть-чуть. Один глоток в бутылке, одну ложку салата, последний кусочек шашлыка.\nДед как-то спросил, не связано ли это с моей боевой подготовкой.\nНет, конечно. Просто кто доел, тот и моет."], "en": ["Interceptor", "One Last Bite", "I’ve got this bad habit of always leaving just a little bit. One sip in the bottle, one spoonful of salad, one last piece of pork.\nOld Man once asked if it had anything to do with my combat training.\nNah. Whoever finishes it has to wash up."]},
];
const picnicPageById = new Map(picnicPages.map(page => [page.id, page]));
const picnicRecipes = picnicPages.filter(page => page.id.startsWith('recipe_'));
const picnicTales = picnicPages.filter(page => page.id.startsWith('tale_'));
export function isHangarPicnicPageId(id) { return picnicPageById.has(id); }
function picnicPageUnlocked(page) {
  return page.id.startsWith('recipe_') || isClassUnlocked(page.id.slice(5));
}
function picnicOwnedPages(bucket) {
  return new Set((Array.isArray(bucket.secondary) ? bucket.secondary : []).filter(id => picnicPageById.has(id)));
}
function picnicPageLabel(page) {
  const [author, title] = isEn() ? page.en : page.ru;
  return `${page.icon} ${author} · ${title}`;
}
export function hangarPicnicSecondaryCount(year = cycleYear()) {
  const { bucket } = readBucket(year);
  return picnicOwnedPages(bucket).size;
}
function hangarPicnicMetricCount(reward, year) {
  return reward.metric === 'secondary' ? hangarPicnicSecondaryCount(year) : collection(year).count;
}

// --- per-year bucket storage -------------------------------------------------
// Bucket fields (unknown fields preserved on write):
//   stage: 'none' | 'artifact_found' | 'active'
//   items: [collected ids]                        (the main collection)
//   secondary: [recipe and tale ids]             (shared drop pool)
//   startedAt, completedAt                        (timestamps, 0/absent = unset)
//   claimedTrails: [trail ids claimed from cards]
//   trailSouvenirs: [ids recorded at claim time]  (souvenir shortlist)
//   selectedTrailId: '' | id                      (the settled souvenir)
function readBucket(year = cycleYear()) {
  const progress = readHangarPicnicProgress(picnicStorage());
  if (!progress.ok) return { ok: false, progress, bucket: {} };
  return { ok: true, progress, bucket: hangarPicnicBucket(progress.data, year) };
}
function writeBucket(patch, year = cycleYear(), preview = false) {
  const state = readBucket(year);
  if (!state.ok) return { ok: false };
  const data = state.progress.data;
  data.years[String(year)] = { ...state.bucket, ...(patch || {}) };
  try {
    const raw = JSON.stringify(data);
    if (preview) previewProgress.set(PROFILE_PREFIX, raw);
    else picnicStorage().setItem(HANGAR_PICNIC_PROGRESS_KEY, raw);
  }
  catch (ignored) { return { ok: false }; }
  return { ok: true, bucket: data.years[String(year)] };
}
function collection(year = cycleYear()) {
  const { bucket } = readBucket(year);
  const owned = new Set((Array.isArray(bucket.items) ? bucket.items : []).filter(id => HANGAR_PICNIC_ITEM_IDS.includes(id)));
  return { ids: [...owned], count: owned.size };
}
function isPlayerHangarPicnicComplete(year = cycleYear()) {
  const { bucket } = readBucket(year);
  return Number.isSafeInteger(bucket.completedAt) && bucket.completedAt > 0;
}

// --- hooks (cloud sync / garage repaint live in init_onboarding) ----------
let hooks = {};
export function registerHangarPicnicHooks(next) { hooks = { ...hooks, ...(next || {}) }; }
function progressChanged() {
  try { hooks.onProgressChanged?.(); } catch (ignored) { /* storage/sync failure must not block the garage UI */ }
  refreshHangarPicnicUi();
}

// The first public start is automatic. Annual windows gate play separately
// so the wardrobe remains available between seasons.
function enabled(nowMs = raidNowMs()) {
  return nowMs >= HANGAR_PICNIC_START_AT || isDevToolsEnabled() || isHangarPicnicDevelopmentPreview();
}
export function isHangarPicnicEventWindow(nowMs = raidNowMs()) {
  return enabled(nowMs) && hangarPicnicCalendar(cycleYear(nowMs), nowMs).canDropOrCollectLoot;
}
export function isHangarPicnicPackWindow(nowMs = raidNowMs()) {
  return (nowMs >= HANGAR_PICNIC_DOWNLOAD_AT || isDevToolsEnabled() || isHangarPicnicDevelopmentPreview())
    && mayRequestHangarPicnicPack(nowMs);
}

// A slider starts a per-profile sandbox. Never overwrite the real save:
// the cloud uploader and profile migration read persistent storage directly.
const previewProgress = new Map();
export function picnicSyncPaused() { return previewProgress.has(PROFILE_PREFIX); }
function picnicStorage() {
  if (!picnicSyncPaused()) return profileStorage;
  const profile = PROFILE_PREFIX;
  return {
    getItem: () => previewProgress.get(profile),
    setItem: (_, raw) => previewProgress.set(profile, raw),
  };
}

// Preserve the last good local profile on malformed input or write failure.
export function mergeCloudPicnic(remote) {
  if (picnicSyncPaused()) return false;
  const local = readHangarPicnicProgress(profileStorage);
  if (!local.ok) return false;
  const merged = mergeHangarPicnicProgress(local.data, remote);
  if (!merged || JSON.stringify(merged.years) === JSON.stringify(local.data.years)) return false;
  try { profileStorage.setItem(HANGAR_PICNIC_PROGRESS_KEY, JSON.stringify(merged)); }
  catch { return false; }
  refreshHangarPicnicUi();
  return true;
}

// --- trail rewards & the finished-cycle souvenir pick -----------------------
export function getHangarPicnicTrailRewardProgress(year = cycleYear()) {
  const { bucket } = readBucket(year);
  const { count } = collection(year);
  const claimed = new Set(Array.isArray(bucket.claimedTrails) ? bucket.claimedTrails : []);
  const selectedTrailId = typeof bucket.selectedTrailId === 'string' ? bucket.selectedTrailId : '';
  const cosmetics = readCosmeticsState();
  return HANGAR_PICNIC_TRAIL_REWARDS.map(reward => {
    const metricCount = hangarPicnicMetricCount(reward, year);
    return {
    ...reward,
    current: Math.min(metricCount, reward.threshold),
    percent: Math.min(100, Math.round(metricCount / reward.threshold * 100)),
    ready: metricCount >= reward.threshold || claimed.has(reward.id),
    selected: selectedTrailId === reward.id,
    owned: claimed.has(reward.id) || cosmetics.unlocked.includes(reward.id),
    equipped: cosmetics.equipped.trail === reward.id,
    };
  });
}

function grantHangarPicnicTrail(trailId, year = cycleYear()) {
  const { bucket } = readBucket(year);
  const claimed = new Set(Array.isArray(bucket.claimedTrails) ? bucket.claimedTrails : []);
  let dirty = false;
  if (!claimed.has(trailId)) { claimed.add(trailId); dirty = true; }
  if (!picnicSyncPaused() && !readCosmeticsState().unlocked.includes(trailId)) {
    if (unlockCosmeticId(trailId, { sync: true })) dirty = true;
  }
  if (dirty) {
    const trailSouvenirs = [...new Set([...(bucket.trailSouvenirs || []), trailId])];
    if (!writeBucket({ claimedTrails: [...claimed], trailSouvenirs }, year).ok) return false;
  }
  return dirty;
}

// The mockup claims a trail from its card: threshold is the condition, the
// tap records the trail into the souvenir shortlist (trailSouvenirs) even
// if live counters later read low.
export function claimHangarPicnicTrailReward(id) {
  if (!isHangarPicnicEventWindow() || isPlayerHangarPicnicComplete() || getHangarPicnicPackStatus().state !== 'ready') return false;
  const reward = getHangarPicnicTrailRewardProgress().find(item => item.id === id);
  if (!reward?.ready || reward.owned || !COSMETIC_TRAILS[id]) return false;
  if (!grantHangarPicnicTrail(id)) return false;
  progressChanged();
  return true;
}

// After the finished cycle ends, a trail stays usable only if it was picked
// as that cycle's souvenir; everything else is archived — until the NEXT
// event starts, when the new cycle's own rules take over (during the event
// itself only voluntary completion archives trails).
export function isHangarPicnicTrailArchived(id, nowMs = raidNowMs()) {
  if (!HANGAR_PICNIC_TRAIL_IDS.includes(id)) return false;
  if (!Number.isFinite(nowMs)) return false;
  const year = souvenirCycleYearAt(nowMs);
  if (readBucket(year).bucket.selectedTrailId === id) return false;
  return isPlayerHangarPicnicComplete(year) || nowMs >= hangarPicnicDates(year).endAt;
}

function dropArchivedHangarPicnicTrail() {
  if (picnicSyncPaused()) return;
  const worn = readCosmeticsState().equipped.trail;
  if (!worn || !isHangarPicnicTrailArchived(worn)) return;
  equipCosmetic('trail', '');
}

export function hangarPicnicSouvenirChoices(year = cycleYear()) {
  const { bucket } = readBucket(year);
  const recorded = new Set(Array.isArray(bucket.trailSouvenirs) ? bucket.trailSouvenirs : []);
  return getHangarPicnicTrailRewardProgress(year)
    .filter(reward => reward.ready || recorded.has(reward.id));
}

export function isHangarPicnicSouvenirPending(nowMs = raidNowMs()) {
  const year = souvenirCycleYearAt(nowMs);
  if (!enabled(nowMs) || (nowMs < hangarPicnicDates(year).endAt && !isPlayerHangarPicnicComplete(year))) return false;
  const settled = getHangarPicnicTrailRewardProgress(year).some(reward => reward.selected);
  return !settled && hangarPicnicSouvenirChoices(year).length > 0;
}

export function chooseHangarPicnicSouvenir(id, nowMs = raidNowMs()) {
  if (!isHangarPicnicSouvenirPending(nowMs)) return false;
  const year = souvenirCycleYearAt(nowMs);
  // The pick only writes the bucket and the cosmetics unlock, renders no
  // pack art — an unloaded pack must not make the button dead (§19.7).
  const availableTrailIds = hangarPicnicSouvenirChoices(year).map(item => item.id);
  if (!availableTrailIds.includes(id) || !COSMETIC_TRAILS[id]) return false;
  const saved = recordHangarPicnicTrailSouvenir(picnicStorage(), {
    year, selectedTrailId: id, availableTrailIds, chosenAt: nowMs,
  });
  if (!saved.ok) return false;
  if (!picnicSyncPaused() && !readCosmeticsState().unlocked.includes(id) && !unlockCosmeticId(id, { sync: true })) return false;
  grantHangarPicnicTrail(id, year);
  progressChanged();
  return true;
}

// Archive list for the wardrobe entry of a finished cycle. Returns null
// while the next event runs (the current cycle owns its trails then).
export function hangarPicnicTrailSouvenirArchive({ nowMs = raidNowMs(), trailIds = [] } = {}) {
  if (!Number.isFinite(nowMs)) return null;
  const finished = finishedCycleYearAt(nowMs);
  if (nowMs >= hangarPicnicDates(finished + 1).startAt) return null;
  if (!Array.isArray(trailIds)) return [];
  return [...new Set(trailIds.filter(id => HANGAR_PICNIC_TRAIL_IDS.includes(id)))];
}

// Voluntary completion: inside [RETIRE_AT, END_AT) of the current cycle
// (or [START_AT, END_AT) when no retire window is configured).
export function completeHangarPicnic(nowMs = raidNowMs()) {
  const year = cycleYear(nowMs);
  const dates = hangarPicnicDates(year);
  const opensAt = dates.retireAt ?? dates.startAt;
  if (!Number.isFinite(nowMs) || nowMs < opensAt || nowMs >= dates.endAt) {
    return { ok: false, reason: 'outside_completion_window' };
  }
  if (!enabled(nowMs) || readBucket(year).bucket.stage !== 'active') return { ok: false, reason: 'inactive' };
  if (isPlayerHangarPicnicComplete(year)) return { ok: true, changed: false };
  const saved = writeBucket({ completedAt: Math.floor(nowMs) }, year);
  if (!saved.ok) return { ok: false, reason: 'storage_unavailable' };
  progressChanged();
  hooks.onCalendarChanged?.();
  return { ok: true, changed: true };
}

// --- board drops: brazier first, then catalog finds -------------------------
// The brazier (picnic_mangal) is the guaranteed first drop (plan §3/D6):
// stage none -> artifact_found (garage conversation) -> active.
// Item drops then roll like spring seeds (regional preference, boss 100%,
// pity counters on the run state). Loot from a previous cycle is refused
// by the collector (year check), same as spring/valentine.
function hangarPicnicCatalogRecord(id) {
  return HANGAR_PICNIC_ITEMS.find(item => item.id === id) || null;
}

// Use the ordinary fortune-cookie roll only after the last page is collected.
// A pending page or a locked pilot does not count as completion.
export function hangarPicnicOwnsDropSlot(nowMs = raidNowMs()) {
  if (!isHangarPicnicEventWindow(nowMs) || getHangarPicnicPackStatus().state !== 'ready') return false;
  const year = cycleYear(nowMs);
  return !isPlayerHangarPicnicComplete(year) && (collection(year).count < HANGAR_PICNIC_ITEM_IDS.length
    || hangarPicnicSecondaryCount(year) < picnicPages.length);
}

export function rollHangarPicnicBoardDrop({
  region = 'earth', isBoss = false, boardLoot = [], canSpawn = true,
  runState = null, rng = Math.random, nowMs = raidNowMs(),
} = {}) {
  if (!isHangarPicnicEventWindow(nowMs) || isPlayerHangarPicnicComplete(cycleYear(nowMs))
      || getHangarPicnicPackStatus().state !== 'ready') return null;
  const year = cycleYear(nowMs);
  const { bucket } = readBucket(year);
  const stage = bucket.stage || 'none';
  const pending = new Set((boardLoot || []).filter(item => item?.year === year)
    .map(item => (item.kind === 'artifact' ? 'artifact' : item.id)));
  if (stage === 'none') {
    if (!canSpawn || pending.has('artifact')) return null;
    return {
      loot: { kind: 'artifact', id: HANGAR_PICNIC_ARTIFACT_ID, year },
      toast: text('Мангал на поле! Нажми, чтобы забрать.', 'Brazier on the board! Tap to collect.'),
    };
  }
  if (stage !== 'active') return null;
  const owned = new Set(collection(year).ids);
  const secondary = owned.size === HANGAR_PICNIC_ITEM_IDS.length;
  const pages = picnicOwnedPages(bucket);
  const pool = secondary
    ? picnicPages.filter(page => !pages.has(page.id) && !pending.has(page.id) && picnicPageUnlocked(page)).map(page => page.id)
    : HANGAR_PICNIC_ITEM_IDS.filter(id => !owned.has(id) && !pending.has(id));
  if (!pool.length) return null;
  let count = 0, since = 8;
  if (runState) {
    count = Math.max(0, Math.min(3, Math.floor(Number(runState.seasonalOrnamentsDroppedThisRun) || 0)));
    since = Math.max(0, Math.min(8, Math.floor(Number(runState.seasonalOrnamentKillsSinceDrop) || 0)));
    since = Math.min(8, since + 1);
    runState.seasonalOrnamentKillsSinceDrop = since;
  }
  if (!canSpawn || (runState && (count >= 3 || since < 8))) return null;
  const regional = pool.filter(id => hangarPicnicCatalogRecord(id)?.region === region);
  const chance = isBoss ? 1 : (regional.length ? 0.55 : 0.35);
  if (rng() >= chance) return null;
  const options = regional.length ? regional : pool;
  const pick = options[Math.max(0, Math.min(options.length - 1, Math.floor(rng() * options.length)))];

  if (runState) {
    runState.seasonalOrnamentsDroppedThisRun = count + 1;
    runState.seasonalOrnamentKillsSinceDrop = 0;
  }
  if (secondary) return { loot: { kind: 'page', id: pick, year }, toast: picnicPageLabel(picnicPageById.get(pick)) };
  return {
    loot: { kind: 'item', id: pick, year },
    toast: text(`Находка · ${hangarPicnicCatalogRecord(pick)?.nameRu || ''}`,
      `Find · ${hangarPicnicCatalogRecord(pick)?.nameEn || ''}`),
  };
}

// A board cell is consumed only after the matching record succeeds.
export function collectHangarPicnicBoardLoot(loot, { nowMs = raidNowMs() } = {}) {
  const unavailable = text('Находку нельзя забрать сейчас.', 'This find cannot be collected now.');
  if (!isHangarPicnicEventWindow(nowMs) || getHangarPicnicPackStatus().state !== 'ready'
      || !loot || !['artifact', 'item', 'page'].includes(loot.kind) || loot.year !== cycleYear(nowMs)) {
    return { keepOnBoard: true, text: unavailable };
  }
  const year = cycleYear(nowMs);
  const { bucket } = readBucket(year);
  const stage = bucket.stage || 'none';
  if (loot.kind === 'artifact') {
    if (stage !== 'none' || loot.id !== HANGAR_PICNIC_ARTIFACT_ID) {
      return { keepOnBoard: true, text: unavailable };
    }
    const saved = writeBucket({
      stage: 'artifact_found',
      startedAt: Math.floor(Number(bucket.startedAt) || 0) || Math.floor(nowMs),
    }, year);
    if (!saved.ok) return { keepOnBoard: true, text: unavailable };
    progressChanged();
    return {
      kind: 'hangar_picnic_artifact',
      text: text('Мангал найден! Загляни в ангар.', 'Brazier found! Visit the Garage.'),
    };
  }
  if (isPlayerHangarPicnicComplete(year)) return { keepOnBoard: true, text: unavailable };
  if (loot.kind === 'page') {
    const page = picnicPageById.get(loot.id);
    if (!page || stage !== 'active' || collection(year).count !== HANGAR_PICNIC_ITEM_IDS.length || !picnicPageUnlocked(page)) {
      return { keepOnBoard: true, text: unavailable };
    }
    const pages = picnicOwnedPages(bucket);
    if (pages.has(page.id)) return { kind: 'duplicate', text: text('Уже в коллекции.', 'Already collected.') };
    pages.add(page.id);
    if (!writeBucket({ secondary: [...pages] }, year).ok) return { keepOnBoard: true, text: unavailable };
    progressChanged();
    return { kind: 'hangar_picnic_page', text: `${picnicPageLabel(page)} · ${pages.size}/${picnicPages.length}` };
  }
  const record = hangarPicnicCatalogRecord(loot.id);
  if (!record || stage !== 'active') return { keepOnBoard: true, text: unavailable };
  const owned = new Set(collection(year).ids);
  if (owned.has(record.id)) {
    return { kind: 'duplicate', text: text('Этот предмет уже в коллекции.', 'Already in your collection.') };
  }
  owned.add(record.id);
  const patch = { items: [...owned] };
  // 20/20 unlocks pages; only voluntary retirement ends drops.
  const saved = writeBucket(patch, year);
  if (!saved.ok) return { keepOnBoard: true, text: unavailable };
  progressChanged();
  return {
    kind: 'hangar_picnic_item',
    text: text(`${record.nameRu} · ${owned.size}/${HANGAR_PICNIC_ITEM_IDS.length}`,
      `${record.nameEn} · ${owned.size}/${HANGAR_PICNIC_ITEM_IDS.length}`),
  };
}

export function isExpiredPicnicLoot(loot, nowMs = raidNowMs()) {
  return nowMs >= hangarPicnicDates(loot.year).endAt || isPlayerHangarPicnicComplete(loot.year);
}

export function isHangarPicnicLootCollectible(loot, nowMs = raidNowMs()) {
  return isHangarPicnicEventWindow(nowMs) && getHangarPicnicPackStatus().state === 'ready'
    && loot?.year === cycleYear(nowMs) && !isPlayerHangarPicnicComplete(loot.year)
    && (['artifact', 'item'].includes(loot.kind) || (loot.kind === 'page' && picnicPageById.has(loot.id)
      && collection(loot.year).count === HANGAR_PICNIC_ITEM_IDS.length && picnicPageUnlocked(picnicPageById.get(loot.id))));
}

export function hangarPicnicBoardArtUrl(loot) {
  if (!isHangarPicnicLootCollectible(loot)) return '';
  if (loot.kind === 'artifact') return getHangarPicnicAssetUrl('stand');
  const asset = HANGAR_PICNIC_ITEM_ASSETS[loot.id];
  return asset ? getHangarPicnicAssetUrl(asset) : '';
}

export function hangarPicnicBoardLabel(loot, nowMs = raidNowMs()) {
  if (!loot || loot.year !== cycleYear(nowMs)) return '';
  if (loot.kind === 'page' && picnicPageById.has(loot.id)) return picnicPageLabel(picnicPageById.get(loot.id));
  if (loot.kind === 'artifact') return text('Мангал', 'Brazier');
  const record = hangarPicnicCatalogRecord(loot.id);
  return record ? text(record.nameRu, record.nameEn) : '';
}

// --- garage + modal rendering -------------------------------------------------
// Visibility rules (one refresh, every surface):
//   scene    : live (stage active, inside the calendar window)
//   pending  : story stage 'artifact_found' (pre-activation teaser)
//   row/btn  : stage 'active', not retired this cycle, window not closed;
//              after END the rows leave the garage entirely — the souvenir
//              entry lives in the wardrobe («Облик») from then on.
//   modal    : refuses before START and after END (the wardrobe souvenir
//              window is a separate modal and stays reachable).
function garageEl(id) { return el(id); }

// Music belongs to the current pack and profile, never to the saved run.
let picnicAudio = null;
function paintPicnicMusic() {
  const button = garageEl(HANGAR_PICNIC_DOM.musicButton);
  if (!button) return;
  const playing = !!picnicAudio;
  button.classList.toggle('is-active', playing);
  button.setAttribute('aria-pressed', String(playing));
  button.setAttribute('aria-label', playing
    ? text('Выключить музыку пикника', 'Turn picnic music off')
    : text('Включить музыку пикника', 'Turn picnic music on'));
}
function stopPicnicMusic() {
  const audio = picnicAudio;
  picnicAudio = null;
  if (audio) {
    audio.pause();
    audio.removeAttribute('src');
  }
  paintPicnicMusic();
}
async function togglePicnicMusic() {
  if (picnicAudio) return stopPicnicMusic();
  if (!isHangarPicnicEventWindow() || isPlayerHangarPicnicComplete() || readBucket().bucket.stage !== 'active') return;
  const src = getHangarPicnicAssetUrl('music');
  if (!src) return;
  const audio = new Audio(src);
  picnicAudio = audio;
  audio.loop = true;
  audio.volume = 0.6;
  audio.addEventListener('error', () => { if (picnicAudio === audio) stopPicnicMusic(); });
  paintPicnicMusic();
  try { await audio.play(); } catch { if (picnicAudio === audio) stopPicnicMusic(); }
}

export function refreshHangarPicnicUi() {
  const nowMs = raidNowMs();
  const { bucket } = readBucket();
  const retired = isPlayerHangarPicnicComplete();
  const live = !retired && enabled(nowMs) && bucket.stage === 'active' && !isHangarPicnicNotStarted(nowMs) && !isHangarPicnicOver(nowMs);
  const scene = garageEl(HANGAR_PICNIC_DOM.scene);
  if (scene) scene.hidden = !live;
  if (live) renderHangarPicnicScene();
  const inSeason = isHangarPicnicEventWindow(nowMs) && !retired;
  if (!inSeason) closeHangarPicnicModal();
  const found = bucket.stage === 'artifact_found';
  const story = garageEl(HANGAR_PICNIC_DOM.finalModal);
  if (story && (!inSeason || !found)) story.hidden = true;
  const talk = text('Поговорить с Дедом о находке', 'Talk to Grandpa about the find');
  const labelEl = garageEl(HANGAR_PICNIC_DOM.label);
  if (labelEl) labelEl.textContent = found ? talk : text('Пикник в ангаре', 'Picnic in the Hangar');
  const modalTitle = garageEl(HANGAR_PICNIC_DOM.modalTitle);
  if (modalTitle) modalTitle.textContent = text('Пикник в ангаре', 'Picnic in the Hangar');
  const row = garageEl(HANGAR_PICNIC_DOM.row);
  const button = garageEl(HANGAR_PICNIC_DOM.button);
  const showRow = inSeason && (found || live);
  if (row) row.hidden = !showRow;
  if (button) {
    button.hidden = !showRow;
    button.setAttribute('aria-controls', found ? HANGAR_PICNIC_DOM.finalModal : HANGAR_PICNIC_DOM.modal);
    button.setAttribute('aria-label', found ? talk : text('Открыть событие «Пикник в ангаре»', 'Open the Picnic in the Hangar event'));
  }
  const progress = garageEl(HANGAR_PICNIC_DOM.progress);
  if (progress) {
    progress.textContent = showRow && live ? `${collection().count}/${HANGAR_PICNIC_ITEM_IDS.length}` : '';
  }
  const music = garageEl(HANGAR_PICNIC_DOM.musicButton);
  if (music) {
    const src = live && getHangarPicnicPackStatus().state === 'ready' && getHangarPicnicAssetUrl('music');
    music.hidden = !src;
    if (picnicAudio && picnicAudio.src !== src) stopPicnicMusic();
    else paintPicnicMusic();
  }
}

// Modal tabs: showcase first, then the event's own surfaces. Tab buttons
// carry data-hangar-picnic-tab; the tabs bar stays hidden until the event is
// live (the modal still opens for the retired/archive read-only view).
export const HANGAR_PICNIC_TABS = Object.freeze(['showcase', 'items', 'quests', 'tales']);
let activeTab = 'showcase';

let picnicMotionObserver = null;
function armPicnicTrailMotion(list) {
  if (document.documentElement.dataset.raidMotion === 'off' || !list || typeof IntersectionObserver !== 'function') return;
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const nav = typeof navigator === 'undefined' ? {} : navigator;
  if ((nav.deviceMemory > 0 && nav.deviceMemory <= 2) || (nav.hardwareConcurrency > 0 && nav.hardwareConcurrency <= 2)) return;
  picnicMotionObserver?.disconnect();
  picnicMotionObserver = new IntersectionObserver(entries => {
    for (const entry of entries) {
      entry.target.classList.toggle('is-motion-visible',
        entry.isIntersecting && document.visibilityState !== 'hidden');
    }
  }, { threshold: 0.2 });
  for (const card of [...(list.children || [])]) picnicMotionObserver.observe(card);
}

function renderHangarPicnicShowcaseTab(body) {
  const { count } = collection();
  const stats = hangarPicnicStats();
  const sun = hangarPicnicSunProgress(stats);
  let trailCards = '';
  for (const reward of getHangarPicnicTrailRewardProgress()) {
    const meta = COSMETIC_TRAILS[reward.id] || {};
    const action = reward.owned
      ? `<span class="hp-trail-owned">${reward.equipped ? text('Надет', 'Worn') : text('Получен', 'Claimed')}</span>`
      : reward.ready
        ? `<button type="button" class="spring-primary-btn hp-trail-claim" data-picnic-claim="${reward.id}">${text('Забрать', 'Claim')}</button>`
        : '';
    trailCards += `<div class="hp-trail-card"><span class="hp-trail-glyph" aria-hidden="true">${meta.sample || ''}</span>`
      + `<div class="hp-trail-main"><div class="hp-trail-title">${text(reward.titleRu, reward.titleEn)}</div>`
      + `<div class="hp-progress"><div style="width:${reward.percent}%"></div></div>`
      + `<div class="hp-trail-meta">${reward.metric === 'secondary' ? text('Байки', 'Tales') : text('Предметы', 'Items')}: ${reward.current}/${reward.threshold}</div></div>${action}</div>`;
  }
  const lamps = HANGAR_PICNIC_SUN_STAGES.map((stage, i) =>
    `<span class="hp-sun-lamp${sun.full || sunStageFraction(stage, stats) === 1 ? ' is-lit' : ''}" title="${text(stage.labelRu, stage.labelEn)}"></span>`).join('');
  const complete = isPlayerHangarPicnicComplete();
  const dates = hangarPicnicDates(cycleYear());
  const nowMs = raidNowMs();
  const canComplete = !complete && nowMs >= (dates.retireAt ?? dates.startAt) && nowMs < dates.endAt;
  body.innerHTML = `<div class="hp-showcase">`
    + `<div class="garage-hangar-picnic-scene hp-viewer" aria-hidden="true"></div>`
    + `<p class="spring-count">${text('Предметы', 'Items')}: ${count}/${HANGAR_PICNIC_ITEM_IDS.length} · ${text('Байки', 'Tales')}: ${hangarPicnicSecondaryCount()}/${picnicPageById.size}</p>`
    + `<div class="hp-sun-row"><span class="hp-sun-label">${text('Искусственное солнце', 'Artificial sun')}: ${Math.round(sun.fraction * 100)}%</span><span class="hp-sun-lamps">${lamps}</span></div>`
    + `<div class="hp-trail-cards">${trailCards}</div>`
    + (complete
      ? `<div class="hp-done">${text('Пикник завершён. Следы ждут тебя в «Облике».', 'Picnic complete. Trails await in Wardrobe.')}</div>`
      : canComplete
        ? `<button type="button" class="spring-primary-btn hp-complete-btn">${text('Завершить пикник', 'Finish the picnic')}</button>`
        : '')
    + `</div>`;
  armPicnicTrailMotion(body.querySelector('.hp-trail-cards'));
  renderHangarPicnicScene(body.querySelector('.hp-viewer'));
  body.querySelectorAll('[data-picnic-claim]').forEach(btn => {
    btn.addEventListener('click', () => {
      if (claimHangarPicnicTrailReward(btn.dataset.picnicClaim)) renderHangarPicnicTabBody(body, 'showcase');
    });
  });
  const finishBtn = body.querySelector('.hp-complete-btn');
  if (finishBtn) {
    finishBtn.addEventListener('click', () => {
      if (completeHangarPicnic().ok) dropArchivedHangarPicnicTrail();
    });
  }
}

// Same region rows, selection and zoom as Spring's Flowers panel.
function renderHangarPicnicItemsTab(body) {
  const owned = new Set(collection().ids);
  const regions = [
    ['fire', text('Огонь', 'Fire'), '#ff8a5c'],
    ['air', text('Воздух', 'Air'), '#7fd0e8'],
    ['earth', text('Земля', 'Earth'), '#8fce74'],
    ['water', text('Вода', 'Water'), '#5cb8e8'],
  ];
  const rows = document.createElement('div');
  rows.className = 'spring-panel-flowers potlist';
  const detail = document.createElement('section');
  detail.className = 'pot-detail';
  detail.setAttribute('aria-live', 'polite');
  const zoom = document.createElement('div');
  zoom.className = 'spring-pot-zoom hp-zoom garage-hangar-picnic-scene';
  zoom.hidden = true;
  zoom.addEventListener('click', () => { zoom.hidden = true; });
  let selected;
  for (const [region, label, color] of regions) {
    const items = HANGAR_PICNIC_ITEMS.filter(item => item.region === region);
    const section = document.createElement('section');
    section.className = 'pot-region';
    section.innerHTML = `<div class="pr-head"><span><span class="pr-dot" style="background:${color}"></span>${label}</span>`
      + `<span class="pr-count">${items.filter(item => owned.has(item.id)).length}/${items.length}</span></div>`;
    const tiles = document.createElement('div');
    tiles.className = 'pr-tiles';
    for (const item of items) {
      if (!owned.has(item.id)) {
        const empty = document.createElement('span');
        empty.className = 'pr-tile is-empty';
        empty.setAttribute('aria-hidden', 'true');
        tiles.appendChild(empty);
        continue;
      }
      const name = text(item.nameRu, item.nameEn);
      const status = text('Найден', 'Found');
      const tile = document.createElement('button');
      tile.type = 'button';
      tile.className = 'pr-tile is-owned';
      tile.setAttribute('aria-label', `${name} · ${status}`);
      tile.setAttribute('aria-pressed', 'false');
      const url = getHangarPicnicAssetUrl(HANGAR_PICNIC_ITEM_ASSETS[item.id]);
      const art = document.createElement(url ? 'img' : 'span');
      if (url) {
        art.src = url;
        art.alt = '';
      } else art.textContent = '✓';
      art.className = 'pr-img';
      tile.appendChild(art);
      const select = () => {
        selected?.classList.remove('is-selected');
        selected?.setAttribute('aria-pressed', 'false');
        selected = tile;
        tile.classList.add('is-selected');
        tile.setAttribute('aria-pressed', 'true');
        const preview = art.cloneNode(true);
        preview.className = 'pd-img';
        const caption = document.createElement('div');
        caption.innerHTML = `<strong class="pd-name">${name}</strong><p class="pd-meta">${label} · ${status}</p>`;
        detail.replaceChildren(preview, caption);
      };
      tile.addEventListener('click', () => {
        select();
        if (!url) return;
        const image = art.cloneNode(true);
        image.alt = name;
        const asset = HANGAR_PICNIC_ITEM_ASSETS[item.id];
        const frame = document.createElement('div');
        frame.className = 'hp-item';
        frame.dataset.picnicId = asset;
        image.className = 'hp-art';
        frame.appendChild(image);
        if (document.documentElement.dataset.raidMotion !== 'off') {
          if (asset === 'fan') {
            image.src = getHangarPicnicAssetUrl('fan_tower');
            image.addEventListener('load', () => sizePicnicFan(frame));
          }
          const build = PICNIC_LAYER_BUILDERS[asset];
          if (build) frame.appendChild(build());
        }
        zoom.replaceChildren(frame);
        zoom.hidden = false;
      });
      if (!selected) select();
      tiles.appendChild(tile);
    }
    section.appendChild(tiles);
    rows.appendChild(section);
  }
  if (!selected) {
    detail.className = 'spring-count';
    detail.textContent = text('Предметов пока нет. Ищи находки в рейдах.', 'No items yet. Look for finds in raids.');
  }
  body.replaceChildren(rows, detail, zoom);
}

function renderHangarPicnicTalesTab(body) {
  const owned = picnicOwnedPages(readBucket().bucket);
  const pages = picnicPages.filter(page => owned.has(page.id));
  const copy = page => isEn() ? page.en : page.ru;
  const portrait = page => {
    const img = document.createElement('img');
    img.alt = '';
    img.className = 'hp-author';
    img.src = page.id.startsWith('recipe_')
      ? raidPortrait({ special: true, type: Number(page.id.slice(7)) })
      : pilotArtPath(CLASS_BY_ID[page.id.slice(5)].race, 'portrait');
    return img;
  };
  const index = document.createElement('div');
  index.className = 'hp-index';
  index.innerHTML = `<div class="hp-secondary-empty"><strong>${text('Байки', 'Tales')} · ${pages.length}/${picnicPages.length}</strong></div>`;
  let scroll = 0;
  function read(i) {
    const page = pages[i];
    const [author, title, story] = copy(page);
    const nav = document.createElement('nav');
    nav.className = 'valentine-letter-nav hp-reader-nav';
    nav.innerHTML = `<button type="button">‹ ${text('Все байки', 'All tales')}</button>`
      + `<button type="button" aria-label="${text('Предыдущая', 'Previous')}">‹</button>`
      + `<span aria-live="polite">${i + 1} / ${pages.length}</span>`
      + `<button type="button" aria-label="${text('Следующая', 'Next')}">›</button>`;
    const [back, prev, next] = nav.querySelectorAll('button');
    back.onclick = () => {
      body.replaceChildren(index);
      body.scrollTop = scroll;
      index.querySelectorAll('.hp-page')[i].focus({ preventScroll: true });
    };
    prev.disabled = i === 0;
    next.disabled = i === pages.length - 1;
    prev.onclick = () => read(i - 1);
    next.onclick = () => read(i + 1);
    const sheet = document.createElement('article');
    sheet.className = 'valentine-letter-page hp-sheet';
    sheet.tabIndex = -1;
    sheet.innerHTML = '<strong></strong><h4></h4><p></p>';
    sheet.prepend(portrait(page));
    sheet.querySelector('strong').textContent = author;
    sheet.querySelector('h4').textContent = title;
    sheet.querySelector('p').textContent = story;
    body.replaceChildren(nav, sheet);
    body.scrollTop = 0;
    sheet.focus({ preventScroll: true });
  }
  pages.forEach((page, i) => {
    const [author, title] = copy(page);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'hp-page';
    const label = document.createElement('span');
    const byline = document.createElement('small');
    byline.textContent = author;
    label.append(byline, title);
    button.append(portrait(page), label);
    button.onclick = () => { scroll = body.scrollTop; read(i); };
    index.appendChild(button);
  });
  body.replaceChildren(index);
}

function renderHangarPicnicQuestsTab(body) {
  const stats = hangarPicnicStats();
  const sun = hangarPicnicSunProgress(stats);
  const list = document.createElement('div');
  list.className = 'spring-panel-quests quest-list hp-quests';
  list.innerHTML = `<strong>${text('Искусственное солнце', 'Artificial sun')} · ${Math.round(sun.fraction * 100)}%</strong>`;
  for (const stage of HANGAR_PICNIC_SUN_STAGES) {
    const n = stage.threshold;
    const final = stage.metric === 'full';
    const goal = final ? text('Собери цепь из 12 плиток или победи 8 особых монстров.', 'Make a chain of 12 tiles or defeat 8 special monsters.')
      : stage.metric === 'chains5Plus' ? text(`Собери ${n} цепей из 5 и более плиток.`, `Make ${n} chains of at least 5 tiles.`)
      : stage.metric === 'tilesCleared' ? text(`Убери ${n} плиток в цепях.`, `Clear ${n} tiles in chains.`)
      : text(`Собери цепь из ${n} плиток.`, `Make a chain of ${n} tiles.`);
    const progress = final ? `${Math.min(stats.maxChain, 12)}/12 ${text('или', 'or')} ${Math.min(stats.specialsKilled, 8)}/8`
      : `${Math.min(stats[stage.metric], n)}/${n}`;
    const fraction = sunStageFraction(stage, stats);
    const card = document.createElement('article');
    card.className = 'quest-card' + (fraction === 1 ? ' is-claimed' : '');
    card.innerHTML = `<div class="q-top"><strong class="q-title">${text(stage.labelRu, stage.labelEn)}</strong>`
      + `<span class="q-prog">${progress}${fraction === 1 ? ' ✓' : ''}</span></div>`
      + `<p class="q-desc">${goal}</p><div class="q-bar" role="progressbar" aria-label="${goal}" aria-valuenow="${Math.floor(fraction * 100)}"><span style="width:${fraction * 100}%"></span></div>`;
    list.appendChild(card);
  }
  body.replaceChildren(list);
}

function renderHangarPicnicTabBody(body, tab) {
  picnicMotionObserver?.disconnect();
  if (tab === 'quests') return renderHangarPicnicQuestsTab(body);
  if (tab === 'items') return renderHangarPicnicItemsTab(body);
  if (tab === 'tales') return renderHangarPicnicTalesTab(body);
  return renderHangarPicnicShowcaseTab(body);
}

export function refreshHangarPicnicLanguage() {
  if (!enabled()) return;
  refreshHangarPicnicUi();
  if (garageEl(HANGAR_PICNIC_DOM.modal)?.hidden === false) openHangarPicnicModal(activeTab);
}

export function openHangarPicnicModal(tab = 'showcase') {
  if (!enabled() || isHangarPicnicNotStarted(raidNowMs()) || isHangarPicnicOver(raidNowMs())) return false;
  const modal = garageEl(HANGAR_PICNIC_DOM.modal);
  if (!modal) return false;
  activeTab = HANGAR_PICNIC_TABS.includes(tab) ? tab : 'showcase';
  const { bucket } = readBucket();
  const retired = isPlayerHangarPicnicComplete();
  if (retired) return false;
  if (bucket.stage === 'artifact_found') return openHangarPicnicArtifactModal();
  if (bucket.stage !== 'active') return false;
  const tabsEl = garageEl(HANGAR_PICNIC_DOM.tabs);
  if (tabsEl) {
    tabsEl.hidden = bucket.stage !== 'active' || retired;
    tabsEl.querySelectorAll('[data-hangar-picnic-tab]').forEach(btn => {
      const index = HANGAR_PICNIC_TABS.indexOf(btn.dataset.hangarPicnicTab);
      btn.textContent = (isEn() ? ['Showcase', 'Items', 'Quests', 'Tales']
        : ['Витрина', 'Предметы', 'Задания', 'Байки'])[index];
      const on = btn.dataset.hangarPicnicTab === activeTab;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-selected', String(on));
    });
  }
  const body = garageEl(HANGAR_PICNIC_DOM.body);
  if (body) {
    body.replaceChildren();
    renderHangarPicnicTabBody(body, activeTab);
    body.scrollTop = 0;
  }
  modal.hidden = false;
  return true;
}

export function closeHangarPicnicModal() {
  picnicMotionObserver?.disconnect();
  const modal = garageEl(HANGAR_PICNIC_DOM.modal);
  if (modal) modal.hidden = true;
}

// Finale + souvenir windows: never open empty, never after settlement.
export function openHangarPicnicSouvenirModal() {
  if (!isHangarPicnicSouvenirPending()) return false;
  const modal = garageEl(HANGAR_PICNIC_DOM.souvenirModal);
  const body = garageEl(HANGAR_PICNIC_DOM.souvenirBody);
  if (!modal || !body) return false;
  const titleEl = garageEl(HANGAR_PICNIC_DOM.souvenirTitle);
  if (titleEl) titleEl.textContent = text('Сувенир сезона', 'Season souvenir');
  body.replaceChildren();
  for (const choice of hangarPicnicSouvenirChoices(souvenirCycleYearAt())) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'spring-primary-btn hp-souvenir-btn';
    const meta = COSMETIC_TRAILS[choice.id] || {};
    btn.innerHTML = `<span aria-hidden="true">${meta.sample || ''}</span>${text(choice.titleRu, choice.titleEn)}`;
    btn.addEventListener('click', () => {
      if (chooseHangarPicnicSouvenir(choice.id)) modal.hidden = true;
    });
    body.appendChild(btn);
  }
  modal.hidden = false;
  return true;
}

export function hangarPicnicArtUrl(id) {
  return getHangarPicnicAssetUrl(id); // '' until the pack is ready — consumers hide the art
}


// --- garage scene: placements, pack art, tool animation layers --------------
// Geometry is the owner-approved tool defaults (768x1376 stage) as fractions;
// `bind: 'stand'` items follow the brazier rect proportionally (plan: pack
// scene uses the same relative shares of the stand rect). Animation layers
// are ported from placement_tool builders verbatim (spans/classes), with
// pack URLs instead of tool asset URLs. No sunbeds: owner removed them
// 2026-12-27 — full sun is just the lit sun sprite.
export const HANGAR_PICNIC_ITEM_ASSETS = Object.freeze({
  pic_fire_coal_bucket: 'bucket',
  pic_fire_basalt_grate: 'grate',
  pic_fire_obsidian_skewers: 'skewers',
  pic_fire_kindling_moss: 'moss',
  pic_fire_kipyatilo_kettle: 'kettle',
  pic_air_hand_bellows: 'bellows',
  pic_air_windmill_fan: 'fan',
  pic_air_sail_canopy: 'canopy',
  pic_air_cloudfluff_hammock: 'hammock_poles',
  pic_air_smoke_cap: 'smoke',
  pic_earth_snack_crate: 'crate',
  pic_earth_slab_table: 'table',
  pic_earth_root_chairs: 'chair',
  pic_earth_boulder_seats: 'stones',
  pic_earth_firewood_stack: 'pile',
  pic_water_springwater_can: 'bidon',
  pic_water_ice_box: 'icebox',
  pic_water_magitech_washbasin: 'washbasin',
  pic_water_kvass_supply: 'jug',
  pic_water_cornichon_jar: 'jar',
});

const HANGAR_PICNIC_STAGE_W = 768;
const HANGAR_PICNIC_STAGE_H = 1376;
// mossFloorY: same spot on the floor when the firewood stack (its support)
// has not been found yet — pile top minus moss height, from tool defaults.
const HANGAR_PICNIC_PLACEMENTS = Object.freeze([
  { id: 'sun', asset: 'sun', x: 296, y: 16, w: 175, sun: true },
  { id: 'fan', asset: 'fan', x: 507, y: 225, w: 104, catalogId: 'pic_air_windmill_fan' },
  { id: 'hammock', asset: 'hammock_poles', x: 433, y: 1021, w: 184, catalogId: 'pic_air_cloudfluff_hammock' },
  { id: 'backchair', asset: 'chair', x: 249, y: 1110, w: 80, flip: true, catalogId: 'pic_earth_root_chairs' },
  { id: 'frontchair', asset: 'chair', x: 140, y: 1103, w: 93, catalogId: 'pic_earth_root_chairs' },
  { id: 'table', asset: 'table', x: 179, y: 1114, w: 121, sy: 0.82, catalogId: 'pic_earth_slab_table' },
  { id: 'canopy', asset: 'canopy', x: 101, y: 985, w: 251, sy: 1.12, catalogId: 'pic_air_sail_canopy' },
  { id: 'washbasin', asset: 'washbasin', x: 101, y: 1144, w: 65, catalogId: 'pic_water_magitech_washbasin' },
  { id: 'icebox', asset: 'icebox', x: 134, y: 1247, w: 85, sy: 1.1, catalogId: 'pic_water_ice_box' },
  { id: 'jar', asset: 'jar', x: 179, y: 1214, w: 21, sy: 1.17, catalogId: 'pic_water_cornichon_jar' },
  { id: 'jug', asset: 'jug', x: 147, y: 1218, w: 23, catalogId: 'pic_water_kvass_supply' },
  { id: 'pile', asset: 'pile', x: 528, y: 1200, w: 113, sy: 1.44, catalogId: 'pic_earth_firewood_stack' },
  { id: 'moss', asset: 'moss', x: 550, y: 1165, w: 73, catalogId: 'pic_fire_kindling_moss', mossFloorY: 1259 },
  { id: 'stand', asset: 'stand', x: 344, y: 1160, w: 113, artifact: true },
  { id: 'bucket', asset: 'bucket', x: 474, y: 1199, w: 33, catalogId: 'pic_fire_coal_bucket' },
  { id: 'grate', asset: 'grate', x: 348.52, y: 1165.27, w: 106.97, bind: 'stand', catalogId: 'pic_fire_basalt_grate' },
  { id: 'kettle', asset: 'kettle', x: 413, y: 1136, w: 33.146, bind: 'stand', catalogId: 'pic_fire_kipyatilo_kettle' },
  { id: 'skewers', asset: 'skewers', x: 347, y: 1160, w: 112, sy: 0.9, bind: 'stand', catalogId: 'pic_fire_obsidian_skewers' },
  { id: 'smoke_cap', asset: 'smoke', x: 339, y: 1025, w: 120.53, sy: 0.97, bind: 'stand', catalogId: 'pic_air_smoke_cap' },
  { id: 'bellows', asset: 'bellows', x: 463, y: 1244, w: 69, catalogId: 'pic_air_hand_bellows' },
  { id: 'bidon', asset: 'bidon', x: 54, y: 1203, w: 33, catalogId: 'pic_water_springwater_can' },
  { id: 'crate', asset: 'crate', x: 667, y: 1227, w: 94, flip: true, catalogId: 'pic_earth_snack_crate' },
  { id: 'stones', asset: 'stones', x: 64, y: 1286, w: 640, catalogId: 'pic_earth_boulder_seats' },
]);
const HANGAR_PICNIC_STAND_ASPECT_H = 524 / 628; // stand.webp 628x524
const HANGAR_PICNIC_FAN_FRAME = Object.freeze({
  width: 476, height: 926, hubX: 200, hubY: 350, stageSize: 680, perspective: 1800,
});

// --- artificial sun: battle-stat stages (plan §5, tree garland precedent) ---
export const HANGAR_PICNIC_SUN_STAGES = Object.freeze([
  { id: 'spark', metric: 'maxChain', threshold: 6, labelRu: 'Искра солнца', labelEn: 'Sun spark' },
  { id: 'chain8', metric: 'maxChain', threshold: 8, labelRu: 'Цепь ×8', labelEn: 'Chain ×8' },
  { id: 'chains5', metric: 'chains5Plus', threshold: 10, labelRu: 'Цепи 5+', labelEn: '5+ chains' },
  { id: 'tiles', metric: 'tilesCleared', threshold: 120, labelRu: 'Плитки', labelEn: 'Tiles cleared' },
  { id: 'chain10', metric: 'maxChain', threshold: 10, labelRu: 'Цепь ×10', labelEn: 'Chain ×10' },
  { id: 'full', metric: 'full', threshold: 1, labelRu: 'Полное солнце', labelEn: 'Full sun' },
]);

function hangarPicnicStats(year = cycleYear()) {
  const { bucket } = readBucket(year);
  const st = bucket.stats && typeof bucket.stats === 'object' ? bucket.stats : {};
  const num = v => Math.max(0, Math.floor(Number(v) || 0));
  return {
    maxChain: num(st.maxChain),
    chains5Plus: num(st.chains5Plus),
    tilesCleared: num(st.tilesCleared),
    specialsKilled: num(st.specialsKilled),
  };
}

function sunStageFraction(stage, stats) {
  const fraction = stage.metric === 'full'
    ? Math.max((stats.maxChain || 0) / 12, (stats.specialsKilled || 0) / 8)
    : (stats[stage.metric] || 0) / stage.threshold;
  return Math.max(0, Math.min(1, fraction));
}

export function hangarPicnicSunProgress(stats = hangarPicnicStats()) {
  let litStages = 0;
  let sum = 0;
  let full = false;
  for (const stage of HANGAR_PICNIC_SUN_STAGES) {
    const p = sunStageFraction(stage, stats);
    if (stage.metric === 'full' && p === 1) full = true;
    sum += p;
    if (p >= 1) litStages += 1;
  }
  if (full) return { litStages: HANGAR_PICNIC_SUN_STAGES.length, full, fraction: 1 };
  return { litStages, full, fraction: sum / HANGAR_PICNIC_SUN_STAGES.length };
}

function hangarPicnicRecordStats(mutate, nowMs) {
  if (!Number.isFinite(nowMs) || !isHangarPicnicEventWindow(nowMs)) return false;
  const year = cycleYear(nowMs);
  const { bucket } = readBucket(year);
  if (bucket.stage !== 'active' || isPlayerHangarPicnicComplete(year)) return false;
  const before = hangarPicnicSunProgress(hangarPicnicStats(year));
  const stats = hangarPicnicStats(year);
  mutate(stats);
  const saved = writeBucket({ stats }, year);
  if (!saved.ok) return false;
  const after = hangarPicnicSunProgress(stats);
  // Milestone-only repaint (tree precedent): plain counter writes stay local.
  if (after.litStages > before.litStages || after.full !== before.full) progressChanged();
  else hooks.onProgressChanged?.();
  return true;
}

// Chain hook (turn_resolution, next to onSeasonalChainResolved).
export function recordHangarPicnicChain(chainLen, { nowMs = raidNowMs() } = {}) {
  const len = Math.floor(Number(chainLen) || 0);
  if (len <= 0) return false;
  return hangarPicnicRecordStats(stats => {
    stats.tilesCleared += len;
    if (len >= 5) stats.chains5Plus += 1;
    if (len > stats.maxChain) stats.maxChain = len;
  }, nowMs);
}

// Special-kill hook (skills_flow kill handling, all special kills).
export function recordHangarPicnicSpecialKill({ nowMs = raidNowMs() } = {}) {
  return hangarPicnicRecordStats(stats => { stats.specialsKilled += 1; }, nowMs);
}

// --- animation layers (ported builders; pack URLs instead of tool assets) ---
function picnicSpan(cls, style) {
  return `<span class="${cls}"${style ? ` style="${style}"` : ''}></span>`;
}

function picnicLayer(className, spriteAssetId, parts) {
  const layer = document.createElement('div');
  layer.className = className;
  if (spriteAssetId) {
    const url = getHangarPicnicAssetUrl(spriteAssetId);
    if (url) layer.style.setProperty('--wa-sprite', `url("${url}")`);
  }
  layer.innerHTML = parts.join('');
  return layer;
}

function buildHangarPicnicFanLayer() {
  const layer = picnicLayer('wa-layer fan-layer', 'fan_blades', []);
  const stage = document.createElement('div');
  stage.className = 'fan-stage';
  const tilt = document.createElement('div');
  tilt.className = 'fan-tilt';
  for (const [cls, asset] of [['fan-rotor', 'fan_blades'], ['fan-hub', 'fan_hub']]) {
    const img = document.createElement('img');
    img.className = cls;
    img.src = getHangarPicnicAssetUrl(asset);
    img.alt = '';
    img.draggable = false;
    img.decoding = 'async';
    img.setAttribute('aria-hidden', 'true');
    tilt.appendChild(img);
  }
  stage.appendChild(tilt);
  layer.appendChild(stage);
  return layer;
}

function paintHangarPicnicFanMetrics() {
  document.querySelectorAll('.garage-hangar-picnic-scene .hp-item[data-picnic-id="fan"]').forEach(sizePicnicFan);
}

function sizePicnicFan(item) {
  const stage = item?.querySelector?.('.fan-stage');
  if (!item || !stage) return;
  const scale = item.getBoundingClientRect().width / HANGAR_PICNIC_FAN_FRAME.width;
  if (!scale) return;
  const size = HANGAR_PICNIC_FAN_FRAME.stageSize * scale;
  stage.style.left = `${HANGAR_PICNIC_FAN_FRAME.hubX * scale - size / 2}px`;
  stage.style.top = `${HANGAR_PICNIC_FAN_FRAME.hubY * scale - size / 2}px`;
  stage.style.width = `${size}px`;
  stage.style.height = `${size}px`;
  const layer = item.querySelector('.fan-layer');
  if (layer) layer.style.setProperty('--fan-perspective', `${HANGAR_PICNIC_FAN_FRAME.perspective * scale}px`);
}

const PICNIC_LAYER_BUILDERS = {
  washbasin() {
    return picnicLayer('wa-layer', 'washbasin', [
      '<div class="wa-thread"></div>',
      '<div class="wa-drop" style="--wa-delay:0s"></div>',
      '<div class="wa-drop" style="--wa-delay:1.1s"></div>',
      '<div class="wa-ripple" style="--wa-delay:.15s"></div>',
      '<div class="wa-ripple" style="--wa-delay:1.05s"></div>',
      '<div class="wa-ripple" style="--wa-delay:1.95s"></div>',
      '<div class="wa-shimmer"></div>',
      '<div class="wa-runes"></div>',
    ]);
  },
  stand() {
    const parts = ['<span class="mg-halo"></span>', '<span class="mg-bed"></span>'];
    for (let i = 0; i < 12; i++) {
      const x = 12 + (i * 76) / 11 + (i % 3) * 1.2;
      const y = 56 + (i % 4) * 3.1;
      parts.push(`<span class="mg-ember" style="--x:${x.toFixed(1)}%;--y:${y.toFixed(1)}%;--dl:${(i * 0.37).toFixed(2)}s;--du:${(2.4 + (i % 5) * 0.42).toFixed(2)}s"></span>`);
    }
    [46.5, 50, 53.5, 57].forEach((x, i) => {
      parts.push(`<span class="mg-flame" style="--x:${x}%;--dl:${(i * 0.23).toFixed(2)}s;--du:${(1.15 + i * 0.19).toFixed(2)}s;--hh:${26 + (i % 2) * 7}%"></span>`);
    });
    for (let i = 0; i < 10; i++) {
      const x = 18 + (i * 64) / 9;
      const dx = (i % 2 ? -1 : 1) * (6 + (i % 4) * 5);
      parts.push(`<span class="mg-spark" style="--x:${x.toFixed(1)}%;--dx:${dx}px;--dl:${(i * 0.53).toFixed(2)}s;--du:${(2.6 + (i % 3) * 0.9).toFixed(2)}s"></span>`);
    }
    return picnicLayer('wa-layer mg-layer', null, parts);
  },
  smoke() {
    return picnicLayer('wa-layer hd-layer', null, [
      '<span class="hd-smoke" style="--x:48%;--dx:-14px;--dl:0s;--du:6.6s"></span>',
      '<span class="hd-smoke" style="--x:50%;--dx:2px;--dl:1.3s;--du:7.2s"></span>',
      '<span class="hd-smoke" style="--x:52%;--dx:12px;--dl:2.6s;--du:6.9s"></span>',
      '<span class="hd-smoke" style="--x:49%;--dx:-6px;--dl:3.9s;--du:7.6s"></span>',
      '<span class="hd-smoke" style="--x:51%;--dx:8px;--dl:5.2s;--du:6.3s"></span>',
      '<span class="hd-heat"></span>',
      '<span class="hd-gleam" style="--x:33%;--y:38%;--sw:30%;--sh:17%;--dx:10px;--du:8.6s;--dl:.4s"></span>',
      '<span class="hd-gleam" style="--x:63%;--y:56%;--sw:24%;--sh:13%;--dx:-12px;--du:9.4s;--dl:3.1s"></span>',
      '<span class="hd-spark"></span>',
    ]);
  },
  moss() {
    return picnicLayer('wa-layer ms-layer', null, [
      '<span class="ms-glow"></span>',
      '<span class="ms-spark" style="--x:27%;--y0:20%;--y1:-28%;--dx:-3px;--dl:0s;--du:13.5s"></span>',
      '<span class="ms-spark" style="--x:38%;--y0:13%;--y1:-35%;--dx:2px;--dl:3.8s;--du:16s"></span>',
      '<span class="ms-spark" style="--x:52%;--y0:6%;--y1:-42%;--dx:4px;--dl:7.5s;--du:12s"></span>',
      '<span class="ms-spark" style="--x:66%;--y0:18%;--y1:-30%;--dx:-2px;--dl:10.2s;--du:15s"></span>',
    ]);
  },
  canopy() {
    return picnicLayer('wa-layer', 'canopy', [
      '<span class="cn-fire"></span>',
      '<span class="cn-flicker"></span>',
      '<span class="cn-shade" style="--x:30%;--y:18%;--rw:11%;--rh:5%;--du:15s;--dl:0s"></span>',
      '<span class="cn-shade" style="--x:52%;--y:22%;--rw:8%;--rh:4%;--du:19s;--dl:4.5s"></span>',
      '<span class="cn-rim"></span>',
    ]);
  },
  hammock_poles() {
    return picnicLayer('wa-layer hm-layer', 'hammock_poles', [
      '<span class="hm-light"></span>',
      '<span class="hm-shade" style="--x:30%;--y:57%;--rx:22%;--ry:11%;--du:8.6s;--dl:0s"></span>',
      '<span class="hm-shade" style="--x:66%;--y:61%;--rx:18%;--ry:9%;--du:10.4s;--dl:3.2s"></span>',
      '<span class="hm-rim"></span>',
    ]);
  },
  sun() {
    return picnicLayer('wa-layer sun-layer', 'sun', [
      '<span class="sun-halo"></span>',
      '<span class="sun-glow"></span>',
    ]);
  },
  fan: buildHangarPicnicFanLayer,
  kettle() {
    return picnicLayer('wa-layer it-layer', null, [
      picnicSpan('it-steam', '--x:7%;--y0:28%;--dx:-10px;--dl:0s;--du:5.2s;--rise:56%;--sw:56%;--sh:36%'),
      picnicSpan('it-steam', '--x:10%;--y0:31%;--dx:9px;--dl:1.8s;--du:5.9s;--rise:62%;--sw:48%;--sh:32%'),
      picnicSpan('it-steam', '--x:5%;--y0:33%;--dx:-3px;--dl:3.4s;--du:6.5s;--rise:50%;--sw:42%;--sh:30%'),
    ]);
  },
  icebox() {
    return picnicLayer('wa-layer it-layer', 'icebox', [picnicSpan('it-frost', '--du:3.6s')]);
  },
  bucket() {
    return picnicLayer('wa-layer it-layer', 'bucket', [
      picnicSpan('it-ember', '--it-rgb:255, 110, 30;--ex:50%;--ey:38%;--ew:88%;--eh:34%;--du:4.7s;--dl:0s'),
      picnicSpan('it-ember', '--it-rgb:255, 190, 80;--ex:43%;--ey:34%;--ew:46%;--eh:22%;--du:3.1s;--dl:1.3s'),
    ]);
  },
  bellows() {
    return picnicLayer('wa-layer it-layer', 'bellows', [picnicSpan('it-sweep', '--du:6s')]);
  },
  grate() {
    return picnicLayer('wa-layer it-layer', 'grate', [
      picnicSpan('it-ember', '--it-rgb:255, 120, 40;--ex:50%;--ey:55%;--ew:85%;--eh:70%;--du:2.35s;--dl:0s'),
      picnicSpan('it-ember', '--it-rgb:255, 175, 75;--ex:50%;--ey:50%;--ew:50%;--eh:45%;--du:1.9s;--dl:.7s'),
    ]);
  },
  skewers() {
    return picnicLayer('wa-layer it-layer', 'skewers', [picnicSpan('it-halo', '--du:5.5s')]);
  },
  pile() {
    return picnicLayer('wa-layer it-layer', 'pile', [
      picnicSpan('it-ember', '--it-rgb:255, 180, 90;--ex:13%;--ey:44%;--ew:20%;--eh:30%;--it-ember-k:.45;--du:4.2s;--dl:.3s'),
      picnicSpan('it-ember', '--it-rgb:255, 170, 80;--ex:30%;--ey:44%;--ew:20%;--eh:30%;--it-ember-k:.45;--du:5.5s;--dl:1.8s'),
      picnicSpan('it-ember', '--it-rgb:255, 185, 95;--ex:41%;--ey:58%;--ew:21%;--eh:31%;--it-ember-k:.45;--du:6.8s;--dl:3.4s'),
      picnicSpan('it-ember', '--it-rgb:255, 170, 80;--ex:52%;--ey:72%;--ew:20%;--eh:30%;--it-ember-k:.45;--du:7.5s;--dl:.9s'),
      picnicSpan('it-ember', '--it-rgb:255, 180, 90;--ex:37%;--ey:82%;--ew:21%;--eh:30%;--it-ember-k:.45;--du:5s;--dl:2.6s'),
    ]);
  },
  table() {
    return picnicLayer('wa-layer it-layer', 'table', [
      picnicSpan('it-ember', '--it-rgb:255, 165, 75;--it-ember-k:.65;--ex:50%;--ey:22%;--ew:78%;--eh:36%;--du:2.35s;--dl:0s'),
    ]);
  },
  chair() {
    return picnicLayer('wa-layer it-layer', 'chair', [picnicSpan('it-wave', '--du:11s')]);
  },
  jar() {
    return picnicLayer('wa-layer it-layer', 'jar', [
      picnicSpan('it-ember', '--it-rgb:120, 220, 90;--it-ember-k:.5;--ex:50%;--ey:45%;--ew:100%;--eh:100%;--du:5.5s'),
      picnicSpan('it-flash', '--x:22%;--y:6%;--sw:8%;--sh:5%;--dl:0s;--du:3.6s'),
      picnicSpan('it-flash', '--x:74%;--y:7%;--sw:8%;--sh:5%;--dl:1.1s;--du:4.4s'),
      picnicSpan('it-flash', '--x:30%;--y:20%;--sw:7%;--sh:4.5%;--dl:2s;--du:3.2s'),
      picnicSpan('it-flash', '--x:16%;--y:48%;--sw:7%;--sh:4.5%;--dl:.6s;--du:5s'),
      picnicSpan('it-flash', '--x:52%;--y:38%;--sw:8%;--sh:5%;--dl:1.7s;--du:4s'),
      picnicSpan('it-flash', '--x:80%;--y:55%;--sw:7%;--sh:4.5%;--dl:2.6s;--du:4.8s'),
      picnicSpan('it-flash', '--x:45%;--y:78%;--sw:8%;--sh:5%;--dl:.3s;--du:5.4s'),
    ]);
  },
  jug() {
    return picnicLayer('wa-layer it-layer', 'jug', [
      picnicSpan('it-ember', '--it-rgb:255, 200, 60;--it-ember-k:.5;--ex:50%;--ey:45%;--ew:100%;--eh:100%;--du:6.5s;--dl:1s'),
      picnicSpan('it-flash', '--x:48%;--y:4%;--sw:8%;--sh:4%;--dl:0s;--du:4s'),
      picnicSpan('it-flash', '--x:30%;--y:11%;--sw:7%;--sh:3.5%;--dl:1.3s;--du:3.4s'),
      picnicSpan('it-flash', '--x:42%;--y:22%;--sw:7%;--sh:3.5%;--dl:2.1s;--du:4.6s'),
      picnicSpan('it-flash', '--x:18%;--y:55%;--sw:8%;--sh:4%;--dl:.7s;--du:5.2s'),
      picnicSpan('it-flash', '--x:45%;--y:68%;--sw:8%;--sh:4%;--dl:1.8s;--du:3.8s'),
      picnicSpan('it-flash', '--x:78%;--y:30%;--sw:7%;--sh:3.5%;--dl:2.8s;--du:5s'),
      picnicSpan('it-flash', '--x:65%;--y:85%;--sw:8%;--sh:4%;--dl:.4s;--du:5.6s'),
    ]);
  },
  bidon() {
    return picnicLayer('wa-layer it-layer', 'bidon', [
      picnicSpan('it-sweep', '--swp-ang:90deg;--swp-from:112%;--swp-to:-12%;--du:6s'),
    ]);
  },
  crate() {
    return picnicLayer('wa-layer it-layer', 'crate', [
      picnicSpan('it-ember', '--it-rgb:255, 170, 80;--it-ember-k:.5;--ex:35%;--ey:22%;--ew:30%;--eh:20%;--du:2.35s'),
      picnicSpan('it-ember', '--it-rgb:255, 170, 80;--it-ember-k:.5;--ex:52%;--ey:31%;--ew:22%;--eh:16%;--du:2.35s;--dl:.12s'),
      picnicSpan('it-ember', '--it-rgb:255, 170, 80;--it-ember-k:.45;--ex:64%;--ey:15%;--ew:15%;--eh:20%;--du:2.35s;--dl:.24s'),
      picnicSpan('it-flash', '--x:8%;--y:42%;--sw:7%;--sh:6%;--dl:0s;--du:4.6s'),
      picnicSpan('it-flash', '--x:29%;--y:50%;--sw:7%;--sh:6%;--dl:1.4s;--du:5.4s'),
      picnicSpan('it-flash', '--x:30%;--y:68%;--sw:8%;--sh:6%;--dl:2.3s;--du:4s'),
      picnicSpan('it-flash', '--x:12%;--y:88%;--sw:7%;--sh:6%;--dl:.7s;--du:5s'),
      picnicSpan('it-flash', '--x:52%;--y:90%;--sw:7%;--sh:6%;--dl:3s;--du:6s'),
      picnicSpan('it-flash', '--x:82%;--y:32%;--sw:7%;--sh:6%;--dl:1.9s;--du:4.4s'),
    ]);
  },
  stones() {
    return picnicLayer('wa-layer it-layer', 'stones', [
      picnicSpan('it-ember', '--it-rgb:255, 155, 75;--it-ember-k:.5;--ex:50%;--ey:42%;--ew:88%;--eh:72%;--du:4.8s'),
    ]);
  },
};

function setHangarPicnicScenePaused(paused) {
  document.querySelectorAll('.garage-hangar-picnic-scene :is(.wa-layer, .sun-motion)').forEach(layer => {
    layer.classList.toggle('wa-paused', !!paused);
  });
}

function renderHangarPicnicScene(host = garageEl(HANGAR_PICNIC_DOM.scene)) {
  if (!host || typeof document === 'undefined') return;
  const { bucket } = readBucket();
  const stage = bucket.stage || 'none';
  host.replaceChildren();
  if (stage === 'none') return;
  const owned = new Set(collection().ids);
  const sun = hangarPicnicSunProgress(hangarPicnicStats());
  host.style.setProperty('--hp-light', String(sun.litStages / HANGAR_PICNIC_SUN_STAGES.length));
  const motionOff = typeof document.documentElement?.dataset?.raidMotion === 'string'
    && document.documentElement.dataset.raidMotion === 'off';
  const stageEl = document.createElement('div');
  stageEl.className = 'hp-stage';
  const standP = HANGAR_PICNIC_PLACEMENTS.find(p => p.id === 'stand');
  const standH = standP.w * HANGAR_PICNIC_STAND_ASPECT_H;
  const pct = (v, of) => `${v / of * 100}%`;
  for (const p of HANGAR_PICNIC_PLACEMENTS) {
    if (p.sun) {
      if (!(sun.fraction > 0)) continue;
    } else if (p.artifact) {
      if (stage !== 'active') continue;
    } else if (!owned.has(p.catalogId)) {
      continue;
    }
    const animatedFan = p.asset === 'fan' && !motionOff;
    const baseAsset = animatedFan ? 'fan_tower' : p.asset;
    const url = getHangarPicnicAssetUrl(baseAsset);
    if (!url) continue;
    let { x, y, w } = p;
    if (p.bind === 'stand') {
      const fx = (p.x - standP.x) / standP.w;
      const fy = (p.y - standP.y) / standH;
      const fw = p.w / standP.w;
      x = standP.x + fx * standP.w;
      y = standP.y + fy * standH;
      w = fw * standP.w;
    }
    if (p.id === 'moss' && !owned.has('pic_earth_firewood_stack')) y = p.mossFloorY;
    const item = document.createElement('div');
    item.className = 'hp-item';
    item.dataset.picnicId = p.id;
    item.style.left = pct(x, HANGAR_PICNIC_STAGE_W);
    item.style.top = pct(y, HANGAR_PICNIC_STAGE_H);
    item.style.width = pct(w, HANGAR_PICNIC_STAGE_W);
    if (p.sun) item.style.opacity = String(Math.max(0, Math.min(1, sun.fraction)));
    const transform = (p.flip || p.sy)
      ? `scaleX(${p.flip ? -1 : 1}) scaleY(${p.sy || 1})` : '';
    const img = document.createElement('img');
    img.className = 'hp-art';
    img.src = url;
    img.alt = '';
    img.draggable = false;
    img.decoding = 'async';
    img.setAttribute('aria-hidden', 'true');
    if (transform) img.style.transform = transform;
    if (p.sun) {
      const motion = document.createElement('div');
      motion.className = motionOff ? 'sun-motion' : 'sun-motion sun-animated';
      motion.appendChild(img);
      item.appendChild(motion);
    } else {
      item.appendChild(img);
    }
    const build = PICNIC_LAYER_BUILDERS[p.asset];
    if (build && !(animatedFan === false && p.asset === 'fan')) {
      try {
        const layer = build();
        if (transform) layer.style.transform = transform;
        img.parentElement.appendChild(layer);
      } catch (ignored) { /* a broken layer must not blank the scene */ }
    }
    stageEl.appendChild(item);
  }
  host.appendChild(stageEl);
  setHangarPicnicScenePaused(document.hidden);
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => paintHangarPicnicFanMetrics());
  } else {
    paintHangarPicnicFanMetrics();
  }
}

// --- brazier found: activation modal (final-modal shell) ---------------------
export function activateHangarPicnic(nowMs = raidNowMs()) {
  if (!isHangarPicnicEventWindow(nowMs)) return false;
  const year = cycleYear(nowMs);
  const { bucket } = readBucket(year);
  if ((bucket.stage || 'none') !== 'artifact_found') return false;
  const saved = writeBucket({ stage: 'active' }, year);
  if (!saved.ok) return false;
  progressChanged();
  return true;
}

const picnicIgnition = [
  ['Родненький... Я тебя по этой вмятине сразу узнал. Это мы ещё до Щелчка с мужиками картошку запекали.', 'There you are, old friend... I’d know that dent anywhere. That’s from when the lads and I baked potatoes before the Snap.'],
  ['Состояние объекта удовлетворительное. Коррозия незначительная. Внутри обнаружены остатки древесного угля и один неопознанный органический объект.', 'Condition satisfactory. Minor corrosion. Contents: traces of charcoal and one unidentified organic object.'],
  ['Картошка, значит, не вся пропала.', 'So we didn’t lose all the potatoes.'],
  ['Настоятельно рекомендую её утилизировать.', 'I strongly recommend disposing of that one.'],
  ['Ладно, не ворчи. Мангал есть, теперь бы столик, навес, чего-нибудь холодненького… И солнышка не хватает.', 'All right, quit fussing. We’ve got a grill. Now we need a little table, a canopy, something cold to drink… Could use a bit of sunshine, too.'],
  ['Восстановление естественного освещения в ангаре невозможно. Однако в резервном отсеке сохранился экспериментальный модуль искусственного солнца.', 'Natural light cannot be restored in the hangar. However, an experimental artificial sun module survived in the reserve bay.'],
  ['И ты всё это время молчал?!', 'And you’re only telling me this now?!'],
  ['Для запуска потребуется энергия, получаемая в ходе боевых операций.', 'Powering it up will require energy generated during combat operations.'],
  ['Ну, значит, ты занимайся солнцем, а я займусь остальным. Ребята вернутся — устроим такой пикник, что ещё сто лет вспоминать будут.', 'Right, you take care of the sun. I’ll handle the rest. When the crew gets back, we’ll have a picnic they’ll still be talking about in a hundred years.'],
  ['Вношу изменения в назначение ангара.', 'Updating the hangar’s designated purpose.'],
  ['Какие ещё изменения?', 'What’s changed?'],
  ['Теперь это место не только для ремонта машин. Но и для отдыха людей.', 'This is no longer just a place for machines to be repaired. It’s a place for people to rest, too.'],
];

export function openHangarPicnicArtifactModal() {
  const year = cycleYear();
  const { bucket } = readBucket(year);
  if (!isHangarPicnicEventWindow() || bucket.stage !== 'artifact_found') return false;
  const modal = garageEl(HANGAR_PICNIC_DOM.finalModal);
  const body = garageEl(HANGAR_PICNIC_DOM.finalBody);
  const title = garageEl(HANGAR_PICNIC_DOM.finalTitle);
  if (!modal || !body || !title) return false;
  title.textContent = text('Да будет свет!', 'Let There Be Light!');
  const showTurn = index => {
    const finished = index === picnicIgnition.length;
    const line = document.createElement('p');
    const speaker = document.createElement('strong');
    speaker.textContent = text('Дед', 'Grandpa');
    if (!finished) line.append(speaker, text(...picnicIgnition[index]));
    const action = document.createElement('button');
    action.type = 'button';
    action.className = finished ? 'spring-primary-btn hp-artifact-btn' : 'spring-primary-btn hp-reply';
    action.textContent = finished ? text('Разжечь мангал', 'Light the brazier')
      : text(...picnicIgnition[index + 1]);
    action.addEventListener('click', () => {
      if (modal.hidden || year !== cycleYear() || !body.contains(action)) return;
      if (!finished) showTurn(index + 2);
      else if (activateHangarPicnic()) modal.hidden = true;
    });
    if (finished) body.replaceChildren(action);
    else body.replaceChildren(line, action);
    if (index) action.focus({ preventScroll: true });
  };
  body.setAttribute('aria-live', 'polite');
  showTurn(0);
  modal.hidden = false;
  return true;
}

// --- dev seeding (panel registry in dev_tools.js DEV_EVENT_BLOCKS) ----------
// Uniform contract: reader reports { pack, inWindow, ... }; apply refuses
// outside the pack window; the exact-N seeding writes the CURRENT cycle.
export function applyDevHangarPicnicProgress({ items, recipes, tales, sun } = {}) {
  if (!isDevToolsEnabled()) return { ok: false, reason: 'dev_disabled' };
  if (!isHangarPicnicPackWindow() || getHangarPicnicPackStatus().state !== 'ready') return { ok: false, reason: 'not_in_window' };
  if (sun !== undefined) {
    if (!collection().count || !Number.isInteger(sun) || sun < 0 || sun > 6) return { ok: false, reason: 'invalid_sun' };
    const stats = { maxChain: [0, 6, 8, 8, 8, 10, 12][sun], chains5Plus: sun >= 3 ? 10 : 0,
      tilesCleared: sun >= 4 ? 120 : 0, specialsKilled: 0 };
    if (!writeBucket({ stats }, cycleYear(), true).ok) return { ok: false, reason: 'storage_unavailable' };
    progressChanged();
    return { ok: true, sun };
  }
  const clamp = (value, max) => Math.max(0, Math.min(max, Math.trunc(Number(value) || 0)));
  const max = HANGAR_PICNIC_ITEM_IDS.length;
  const want = items === undefined ? collection().count : clamp(items, max);
  if (want < max && (recipes !== undefined || tales !== undefined)) return { ok: false, reason: 'main_incomplete' };
  const { bucket } = readBucket();
  const owned = picnicOwnedPages(bucket);
  const select = (catalog, value) => value === undefined ? catalog.filter(page => owned.has(page.id))
    : catalog.slice(0, clamp(value, catalog.length));
  const patch = {
    items: HANGAR_PICNIC_ITEM_IDS.slice(0, want), completedAt: null,
    stage: want ? 'active' : 'none', startedAt: want ? bucket.startedAt || raidNowMs() : 0,
    secondary: want === max ? [...select(picnicRecipes, recipes), ...select(picnicTales, tales)].map(page => page.id) : [],
  };
  if (!want) patch.stats = {};
  const saved = writeBucket(patch, cycleYear(), true);
  if (!saved.ok) return { ok: false, reason: 'storage_unavailable' };
  progressChanged();
  return { ok: true, items: want };
}

export function readDevHangarPicnicProgress() {
  const owned = picnicOwnedPages(readBucket().bucket);
  return {
    pack: getHangarPicnicPackStatus().state,
    inWindow: isHangarPicnicPackWindow(),
    items: collection().count,
    recipes: picnicRecipes.filter(page => owned.has(page.id)).length,
    tales: picnicTales.filter(page => owned.has(page.id)).length,
    sun: hangarPicnicSunProgress().litStages,
    sunLit: Math.round(hangarPicnicSunProgress(hangarPicnicStats()).fraction * 100),
  };
}

// --- init ----------------------------------------------------------------------
export function initHangarPicnic() {
  initHangarPicnicPackLoader();
  if (typeof window !== 'undefined' && !window.__RAID_HANGAR_PICNIC_UI_BOUND__) {
    window.__RAID_HANGAR_PICNIC_UI_BOUND__ = true;
    garageEl(HANGAR_PICNIC_DOM.musicButton)?.addEventListener('click', togglePicnicMusic);
    window.addEventListener('pagehide', stopPicnicMusic);
    garageEl(HANGAR_PICNIC_DOM.tabs)?.addEventListener('click', event => {
      const tab = event.target.closest('[data-hangar-picnic-tab]')?.dataset.hangarPicnicTab;
      if (tab) openHangarPicnicModal(tab);
    });
    garageEl(HANGAR_PICNIC_DOM.button)?.addEventListener?.('click', () => openHangarPicnicModal());
    const dialogs = [
      [HANGAR_PICNIC_DOM.souvenirModal, HANGAR_PICNIC_DOM.souvenirClose],
      [HANGAR_PICNIC_DOM.finalModal, HANGAR_PICNIC_DOM.finalClose],
      [HANGAR_PICNIC_DOM.modal, HANGAR_PICNIC_DOM.modalClose],
    ];
    for (const [id, closeId] of dialogs) {
      const dialog = garageEl(id);
      if (!dialog) continue;
      garageEl(closeId)?.addEventListener('click', () => { dialog.hidden = true; });
      dialog.addEventListener('click', event => {
        if (event.target === dialog) dialog.hidden = true;
      });
    }
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      const zoom = garageEl(HANGAR_PICNIC_DOM.body)?.querySelector('.spring-pot-zoom:not([hidden])');
      if (zoom) { zoom.hidden = true; return; }
      for (const [id] of dialogs) {
        const dialog = garageEl(id);
        if (dialog && !dialog.hidden) { dialog.hidden = true; return; }
      }
    });
    window.addEventListener('raid:hangar-picnic-pack-status', () => {
      refreshHangarPicnicUi();
      dropArchivedHangarPicnicTrail();
      hooks.onCalendarChanged?.();
      const modal = garageEl(HANGAR_PICNIC_DOM.souvenirModal);
      if (modal && !modal.hidden && !isHangarPicnicSouvenirPending()) modal.hidden = true;
    });
    document.addEventListener('raid:profile-switched', () => {
      stopPicnicMusic();
      closeHangarPicnicModal();
      for (const id of [HANGAR_PICNIC_DOM.finalModal, HANGAR_PICNIC_DOM.souvenirModal]) {
        const modal = garageEl(id);
        if (modal) modal.hidden = true;
      }
      refreshHangarPicnicUi();
      dropArchivedHangarPicnicTrail();
    });
    document.addEventListener('visibilitychange', () => {
      setHangarPicnicScenePaused(document.hidden);
      if (!document.hidden) armPicnicTrailMotion(document.querySelector('.hp-trail-cards'));
    });
    window.addEventListener('resize', () => paintHangarPicnicFanMetrics());
  }
  try { dropArchivedHangarPicnicTrail(); } catch (ignored) { /* cosmetic cleanup is best-effort */ }
  refreshHangarPicnicUi();
}
