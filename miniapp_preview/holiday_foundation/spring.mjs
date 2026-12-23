// Spring-event calendar and profile-scoped progress helpers ("Virus Ikebany").
// Seeds drop from battles by region between Mar 5 and Apr 30; every collected
// seed plants one of 20 pots (4 cabinets x 5 shelves) on the garage showcase.
// Growth is per pot from its planting time: seed <24h, sprout 24-72h, flower
// after that (see docs/SPRING_EVENT_PLAN.md). Ikebanas are found only via
// battle capsules, never by pot milestones. Dates are UTC and windows are
// half-open, mirroring holiday_foundation/valentine.mjs: the calendar
// describes windows only — drop/pickup gating lives in the runtime layer.
// Artwork ships later in a hosted pack (v1). See docs/SPRING_EVENT_PLAN.md.
import { isDevToolsEnabled, raidNowMs } from '../src/dev_clock.js';

export const SPRING_PROGRESS_KEY = 'raid:spring:v1';
// The next agreed event cycle, not an assumption that it repeats every year.
export const SPRING_CYCLE_YEAR = 2027; // legacy default only; runtime resolves the cycle by date
export const SPRING_POT_COUNT = 20;
export const SPRING_REGIONS = Object.freeze(['fire', 'air', 'earth', 'water']);

const PROGRESS_VERSION = 2;
const DAY_MS = 86_400_000;

// Showcase pots in cabinet order (fire, air, earth, water; shelf 0 is the
// bottom shelf), mirroring CABINETS in design/mockups/spring/scene.html.
export const SPRING_POTS = Object.freeze([
  { id: "spr_fire_pyromaniac", region: "fire", glyph: "🌺", nameRu: "Лютик-пироман", nameEn: "Pyromaniac Buttercup", cabinet: 0, shelf: 0 },
  { id: "spr_fire_poppy", region: "fire", glyph: "🔥", nameRu: "Мак «Костерок»", nameEn: "Bonfire Poppy", cabinet: 0, shelf: 1 },
  { id: "spr_fire_tulip", region: "fire", glyph: "🌷", nameRu: "Тюльпан «Поджигай!»", nameEn: "Arson Tulip", cabinet: 0, shelf: 2 },
  { id: "spr_fire_hibiscus", region: "fire", glyph: "🌹", nameRu: "Роза «Фейерверк»", nameEn: "Firework Hibiscus", cabinet: 0, shelf: 3 },
  { id: "spr_fire_edelweiss", region: "fire", glyph: "🥀", nameRu: "Эдельвейс на углях", nameEn: "Ember Edelweiss", cabinet: 0, shelf: 4 },
  { id: "spr_air_dandelion", region: "air", glyph: "🌼", nameRu: "Одуванчик-невидимка", nameEn: "Invisible Dandelion", cabinet: 1, shelf: 0 },
  { id: "spr_air_daisy", region: "air", glyph: "💮", nameRu: "Облачная ромашка", nameEn: "Cloud Daisy", cabinet: 1, shelf: 1 },
  { id: "spr_air_aster", region: "air", glyph: "🌸", nameRu: "Астра «Самолётик»", nameEn: "Paper-Plane Aster", cabinet: 1, shelf: 2 },
  { id: "spr_air_windflower", region: "air", glyph: "🪻", nameRu: "Цветок-ветер", nameEn: "Tailwind Bloom", cabinet: 1, shelf: 3 },
  { id: "spr_air_puffball", region: "air", glyph: "🌾", nameRu: "Пушинка", nameEn: "Featherhead Puffbloom", cabinet: 1, shelf: 4 },
  { id: "spr_earth_partisan", region: "earth", glyph: "🌱", nameRu: "Подснежник-партизан", nameEn: "Partisan Snowdrop", cabinet: 2, shelf: 0 },
  { id: "spr_earth_carrot", region: "earth", glyph: "🥕", nameRu: "Морковь-цветок", nameEn: "Surprise Carrotflower", cabinet: 2, shelf: 1 },
  { id: "spr_earth_cactus", region: "earth", glyph: "🌵", nameRu: "Кактус-оптимист", nameEn: "Optimist Cactus", cabinet: 2, shelf: 2 },
  { id: "spr_earth_clover", region: "earth", glyph: "🍀", nameRu: "Клевер «Везунчик»", nameEn: "Lucky Clover", cabinet: 2, shelf: 3 },
  { id: "spr_earth_rockbreaker", region: "earth", glyph: "🌿", nameRu: "Камнеломка «Скалолаз»", nameEn: "Mountaineer Saxifrage", cabinet: 2, shelf: 4 },
  { id: "spr_water_lily", region: "water", glyph: "🪷", nameRu: "Кувшинка-ныряльщица", nameEn: "Diving Waterlily", cabinet: 3, shelf: 0 },
  { id: "spr_water_onion", region: "water", glyph: "🧅", nameRu: "Морской лук «Капитан»", nameEn: "Captain Sea Onion", cabinet: 3, shelf: 1 },
  { id: "spr_water_jelly", region: "water", glyph: "🪼", nameRu: "Медуза-цветок «Дрейф»", nameEn: "Drift Jellybloom", cabinet: 3, shelf: 2 },
  { id: "spr_water_lotus", region: "water", glyph: "🪷", nameRu: "Лотос «Водолаз»", nameEn: "Diver Lotus", cabinet: 3, shelf: 3 },
  { id: "spr_water_reeds", region: "water", glyph: "🌱", nameRu: "Камыш «Дудник»", nameEn: "Flautist Reed", cabinet: 3, shelf: 4 },
]);
export const SPRING_POT_IDS = Object.freeze(SPRING_POTS.map(pot => pot.id));
const SPRING_POT_ID_SET = new Set(SPRING_POT_IDS);

// Per-pot growth stages by age since planting: day one is a seed, then two
// days a sprout, then a flower (mockup stageOf / plan growth formula).
export const SPRING_STAGES = Object.freeze([
  { id: 'empty', nameRu: 'Пусто', nameEn: 'Empty', minAgeMs: null },
  { id: 'seed', nameRu: 'Зерно', nameEn: 'Seed', minAgeMs: 0 },
  { id: 'sprout', nameRu: 'Росток', nameEn: 'Sprout', minAgeMs: DAY_MS },
  { id: 'flower', nameRu: 'Цветок', nameEn: 'Flower', minAgeMs: 3 * DAY_MS },
]);

// Ikebanas (approved mockup catalog): found only via battle capsules.
// kind is 'pilot' (10 entries) or 'monster' (31 entries).
export const SPRING_IKEBANAS = Object.freeze([
  { id: "spr_ikebana_01", kind: "pilot", symbol: "🫖", nameRu: "Термос и одна ветка", nameEn: "A Thermos and One Branch", authorRu: "Наёмник (Дед)", authorEn: "Mercenary (Old Man)", styleRu: "из того, что было в гараже", styleEn: "from whatever was in the garage", textRu: "Вазу в ангаре не завезли — вставил ветку в термос. Чай остыл, икебана стоит. Сломается — починим проволокой: у нас тут всё держится на упрямстве.", textEn: "No vase ever made it to the hangar — so he stuck a branch in a thermos. The tea went cold, the ikebana stands. Breaks? We'll fix it with wire: everything here runs on stubbornness." },
  { id: "spr_ikebana_02", kind: "pilot", symbol: "🔨", nameRu: "Собрано двумя ударами", nameEn: "Assembled in Two Hits", authorRu: "Штурмовик", authorEn: "Assault", styleRu: "стиль: с разбегу", styleEn: "style: full sprint", textRu: "Сложил с разбегу и добил потяжелее: что не встало — то прижалось. Ваза не нужна, композиция держится на честном смятии. Пахнет машинным маслом — и это подпись автора.", textEn: "Threw it together at a run and finished it with something heavier: what didn't stand, got pressed down. No vase needed — the composition holds together by honest crumpling. Smells like machine oil, and that's the author's signature." },
  { id: "spr_ikebana_03", kind: "pilot", symbol: "♟️", nameRu: "Семь ветвей по расчёту", nameEn: "Seven Branches by the Numbers", authorRu: "Тактик", authorEn: "Tactician", styleRu: "стиль: по расчёту", styleEn: "style: by calculation", textRu: "Разложила по расчёту: семь ветвей, ноль сквозняков, вероятность, что не рухнет, — 95,3%. Остальные 4,7% — я всё ещё сплю, композиция вольна удивить.", textEn: "Arranged by calculation: seven branches, zero drafts, a 95.3% chance it won't collapse. The remaining 4.7% — I'm still asleep, the composition is free to surprise." },
  { id: "spr_ikebana_04", kind: "pilot", symbol: "🧪", nameRu: "Культура вместо цветка", nameEn: "Culture Instead of a Flower", authorRu: "Биохимик", authorEn: "Biochemist", styleRu: "стиль: лабораторный", styleEn: "style: laboratory", textRu: "Цветы не рвала — вырастила в склянках. Левый подсумок не трясти: там культура, которая не любит резких движений. Композиция пахнет лабораторией и лёгким укором тем, кто суёт руки куда не надо.", textEn: "Didn't pick flowers — grew them in flasks. Don't shake the left pouch: there's a culture in there that dislikes sudden movements. The composition smells of laboratory and mild reproach toward anyone who sticks their hands where they don't belong." },
  { id: "spr_ikebana_05", kind: "pilot", symbol: "🧾", nameRu: "Строго по описи", nameEn: "Strictly by the Inventory", authorRu: "Снабженец", authorEn: "Quartermaster", styleRu: "стиль: складской", styleEn: "style: warehouse", textRu: "Списал три цветка по накладной, четвёртый не числится, но наличествует — его и ставим в центр. Ваза — пустая канистра, опись прилагается. Всё сходится, кроме четвёртого цветка, но он того стоил.", textEn: "Wrote off three flowers by invoice; the fourth isn't on any list, but it exists — so it's going in the center. The vase is an empty canister, inventory attached. Everything adds up except the fourth flower, but it was worth it." },
  { id: "spr_ikebana_06", kind: "pilot", symbol: "♨️", nameRu: "Палить — это дизайн", nameEn: "Burning Is the Design", authorRu: "Термит", authorEn: "Thermite", styleRu: "стиль: зачистка", styleEn: "style: cleanup", textRu: "Сложил из того, что обычно зачищаю: подгоревшие стебли и лёгкий запах гари. Не брак — подпись. Если пахнет слабо, значит, композиция ещё шикарно уцелела.", textEn: "Built from what I usually clean up: scorched stems and a light smell of burning. Not a defect — a signature. If the smell is faint, the composition survived suspiciously well." },
  { id: "spr_ikebana_07", kind: "pilot", symbol: "🩹", nameRu: "Третий — в запас", nameEn: "Third, Just in Case", authorRu: "Выживальщик", authorEn: "Survivalist", styleRu: "стиль: пригодится", styleEn: "style: will come in handy", textRu: "Сложил третью икебану: две первые уже спасли кому-то настроение. Ваза — банка из-под тушёнки, свежая и почти новая. Композиция продержится долго: проверено стазисом.", textEn: "Made a third ikebana: the first two already saved someone's mood. The vase is a tin can from stew — fresh and almost new. The composition will last a long time: tested by stasis." },
  { id: "spr_ikebana_08", kind: "pilot", symbol: "🛡️", nameRu: "По-крупному", nameEn: "Going Big", authorRu: "Бронник", authorEn: "Armorer", styleRu: "стиль: максимум", styleEn: "style: maximum", textRu: "Мелочиться на три стебля — не мой профиль. Собрала связку из десяти: десятый — на всякий случай, для пафоса. Ваза тяжелее самой композиции — это нормально, это вес.", textEn: "Pinching pennies on three stems isn't my profile. She assembled a bundle of ten: the tenth is just in case, for grandeur. The vase outweighs the composition itself — that's normal, that's weight." },
  { id: "spr_ikebana_09", kind: "pilot", symbol: "⬆️", nameRu: "Строго снизу вверх", nameEn: "Strictly Bottom to Top", authorRu: "Проломщик", authorEn: "Breacher", styleRu: "стиль: апперкот", styleEn: "style: uppercut", textRu: "Поставил вертикально и только вверх: корни наружу, цветы — куда дотянутся. Ухватиться есть за что — проверено снизу. Осталось не уронить эту вертикаль на автора.", textEn: "Set it vertical and only upward: roots out, flowers wherever they reach. There's something to grab onto — tested from below. Now just don't drop this vertical onto the author." },
  { id: "spr_ikebana_10", kind: "pilot", symbol: "🏃", nameRu: "Собрано на скорости", nameEn: "Assembled at Speed", authorRu: "Перехватчик", authorEn: "Interceptor", styleRu: "собрано на скорости", styleEn: "assembled at speed", textRu: "Долго возились? Я бы уже дважды успел всё собрать. Стебли подстрижены точно, ваза — по дороге, композиция — на скорости. Минимум лишнего, максимум темпа.", textEn: "Took you long? I'd have assembled it twice by now. Stems trimmed precise, vase grabbed on the way, composition at speed. Minimum fuss, maximum tempo." },
  { id: "spr_ikebana_11", kind: "monster", symbol: "🌹", nameRu: "Роза, которая отвечает", nameEn: "The Rose That Answers Back", authorRu: "Колючка", authorEn: "Spiky", styleRu: "из шипов и колючек", styleEn: "from thorns and prickles", textRu: "Сложил из шипов и колючек: тронёшь — шип вежливо напомнит о себе. Ваза понадобилась не для воды, а чтобы композиция никого не уронила. Роза отвечает за каждый шип лично.", textEn: "Built from thorns and prickles: touch it and a thorn politely reminds you of itself. A vase was needed not for water, but so the composition wouldn't knock anyone down. The rose personally answers for every thorn." },
  { id: "spr_ikebana_12", kind: "monster", symbol: "🪙", nameRu: "Сдача — цветами", nameEn: "Change, in Flowers", authorRu: "Золотой", authorEn: "Golden", styleRu: "из монет и спешки", styleEn: "from coins and joyful haste", textRu: "Сложил из монет и счастливой спешки: любуйся быстро, пока композиция не передумала блестеть. Каждая монета — на своём месте и, кажется, уже потрачена взглядом. Ловить сдачу цветами — отдельный вид удовольствия.", textEn: "Built from coins and joyful haste: admire it quickly, before the composition changes its mind about shining. Every coin is in its place and seems already spent by your gaze. Catching your change in flowers is a separate kind of pleasure." },
  { id: "spr_ikebana_13", kind: "monster", symbol: "💊", nameRu: "Перевязка для цветов", nameEn: "Bandages for the Flowers", authorRu: "Знахарь", authorEn: "Healer", styleRu: "из бинтов и склянок", styleEn: "from bandages and flasks", textRu: "Собрал из бинтов, склянок и бодрости. Цветы перевязаны, политы и довольны: у нас никто не вянет без присмотра. Если композиция поникла — ей срочно нужен чай и полотенце.", textEn: "Gathered from bandages, flasks and vigor. The flowers are bandaged, watered and content: nobody wilts here unattended. If the composition droops — it urgently needs tea and a towel." },
  { id: "spr_ikebana_14", kind: "monster", symbol: "👀", nameRu: "Композиция, которой нет", nameEn: "The Composition That Isn't", authorRu: "Невидимый", authorEn: "Invisible", styleRu: "из воздуха", styleEn: "from air", textRu: "Ищешь по запаху? Ваза пустая, стебли — воздух, композицию держит воображение. Стоит строго для своих — то есть увидеть её могут только те, кто очень верит.", textEn: "Looking by smell? The vase is empty, the stems are air, imagination holds the composition together. Strictly for one's own people — only those who really believe can see it." },
  { id: "spr_ikebana_15", kind: "monster", symbol: "🧴", nameRu: "С лимоном и гвоздями", nameEn: "With Lemon and Nails", authorRu: "Кислотный", authorEn: "Acidic", styleRu: "из испорченного", styleEn: "from spoiled stuff", textRu: "Сложил из испорченного и пахучего: лимон с гвоздями, склянки, ржавые стебли. Аромат — как пробовать то самое на вкус: кисло, дерзко и лучше не повторять. Ваза от такой композиции держится из последних сил.", textEn: "Built from spoiled and pungent things: a lemon with nails, flasks, rusty stems. The aroma is like tasting that very thing: sour, daring, and better not repeated. The vase is holding on by its last strength from such a composition." },
  { id: "spr_ikebana_16", kind: "monster", symbol: "🌋", nameRu: "Горячая композиция", nameEn: "Hot Composition", authorRu: "Огненный", authorEn: "Flaming", styleRu: "подпалено по кругу", styleEn: "singed all around", textRu: "Подпалил по кругу — из подгоревших стеблей и сложил. Композиция греет лучше, чем обещает, и пахнет честным костром. Руки к вазе не тянуть: дизайн горячий.", textEn: "Singed all around — and built from scorched stems. The composition warms better than it promises and smells of an honest bonfire. Don't reach for the vase: the design is hot." },
  { id: "spr_ikebana_17", kind: "monster", symbol: "❄️", nameRu: "Замороженные ромашки", nameEn: "Frozen Daisies", authorRu: "Стужа", authorEn: "Freezing", styleRu: "из льда и покоя", styleEn: "from ice and calm", textRu: "Заморозил композицию целиком: льдинки вместо росы, ромашки в инее, покой — как в холодильнике у Деда. Не роняй — треснет. Холодно — значит, по-нашему.", textEn: "Froze the whole composition: ice crystals instead of dew, daisies in frost, calm like in Grandpa's fridge. Don't drop it — it'll crack. Cold means: our way." },
  { id: "spr_ikebana_18", kind: "monster", symbol: "☠️", nameRu: "Химия между стеблями", nameEn: "Chemistry Between the Stems", authorRu: "Отравленный", authorEn: "Poisonous", styleRu: "из ядов и склянок", styleEn: "from poisons and flasks", textRu: "Сложил из того, от чего хочется открыть форточку: едкие склянки, кислые стебли, химия между ветвями. Композиция пахнет лабораторией после неудачного опыта — то есть честно.", textEn: "Built from things that make you want to open a window: caustic flasks, sour stems, chemistry between the branches. The composition smells of a laboratory after a failed experiment — which is to say, honest." },
  { id: "spr_ikebana_19", kind: "monster", symbol: "💣", nameRu: "С бикфордовым шнуром", nameEn: "With a Burning Fuse", authorRu: "Подрывник", authorEn: "Bomber", styleRu: "из бикфордова шнура", styleEn: "from a burning fuse", textRu: "Собрал вокруг шнура и с достоинством ждёт красивой кульминации. Композиция смотрит на тебя, ты — на композицию; громкий финал уже включён в дизайн. Отойти лучше вместе с вазой.", textEn: "Assembled around a fuse cord and now dignifiedly awaits a beautiful climax. The composition looks at you, you look at the composition; a loud finale is already included in the design. Better step aside together with the vase." },
  { id: "spr_ikebana_20", kind: "monster", symbol: "👁️", nameRu: "Перебежчик в вазе", nameEn: "Defector in a Vase", authorRu: "Наблюдатель", authorEn: "Overseer", styleRu: "из чужих мечей", styleEn: "from someone else's swords", textRu: "Каждый стебель здесь смотрит на тебя, а ты смотри на композицию. Ещё недавно это были чужие мечи, теперь — штатное украшение вазы. Пересобирать не надо: она сама пересобралась и довольна.", textEn: "Every stem here looks at you — and you look at the composition. These were someone else's swords not long ago; now they're the vase's regular decor. No need to reassemble: it reassembled itself and is pleased." },
  { id: "spr_ikebana_21", kind: "monster", symbol: "🫧", nameRu: "Ваза не уцелела", nameEn: "The Vase Didn't Survive", authorRu: "Едкий", authorEn: "Corrosive", styleRu: "из ржавчины", styleEn: "from rust", textRu: "Сложил из того, что не починилось: ржавые стебли и облезлая ваза. Композиция приехала целой, ваза — нет, зато характер — оригинал. Пахнет гаражом, в котором что-то отсырело навсегда.", textEn: "Built from what couldn't be fixed: rusty stems and a peeling vase. The composition arrived intact, the vase didn't — but character is original. Smells of a garage where something has been damp forever." },
  { id: "spr_ikebana_22", kind: "monster", symbol: "💰", nameRu: "Честно стыренная", nameEn: "Honestly Swiped", authorRu: "Вор", authorEn: "Thief", styleRu: "из чужого", styleEn: "from someone else's", textRu: "Композиция стырена честно у соседнего плана, плата за доставку уже внутри. Каждый стебель — с чужой полки и с чистой совестью. Верну, если догонишь вазу.", textEn: "The composition was honestly swiped from the neighboring plan, delivery fee already inside. Every stem is from someone else's shelf and with a clear conscience. I'll return it if you catch the vase." },
  { id: "spr_ikebana_23", kind: "monster", symbol: "🔀", nameRu: "Сел не туда", nameEn: "Seated All Wrong", authorRu: "Хаотический", authorEn: "Chaotic", styleRu: "из случайного", styleEn: "from random", textRu: "Икебана сложена случайно: каждый элемент выбрал себя сам и сел не туда. Соседи меняются, ваза качается, композиция довольна. Порядок? Нет, не слышали — здесь стиль.", textEn: "The ikebana came together by chance: every element chose itself and sat in the wrong place. Neighbors keep changing, the vase sways, the composition is content. Order? Never heard of it — style lives here." },
  { id: "spr_ikebana_24", kind: "monster", symbol: "🌑", nameRu: "Ни одной искры", nameEn: "Not a Single Spark", authorRu: "Антимаг", authorEn: "Antimage", styleRu: "из мёртвой техники", styleEn: "from dead technology", textRu: "Композицию сложил из отключённой техники: ни одной искры, ни одного свечения. Тишина, ваза греется только от соседних ламп. Задай вопрос, кто тут главный техник, — может, станет чуть теплее.", textEn: "Assembled from shut-down technology: not a single spark, not a single glow. Silence; the vase warms only from the neighboring lamps. Ask which one of us is the head technician here — maybe it gets a little warmer." },
  { id: "spr_ikebana_25", kind: "monster", symbol: "🗡️", nameRu: "Одна игла", nameEn: "One Needle", authorRu: "Ассасин", authorEn: "Assassin", styleRu: "из одной иглы", styleEn: "from a single needle", textRu: "Композиция из одного стебля-иглы: поставил у самой полки и самодовольно отошёл. Встречать её надо повыше и подальше — игла не любит лишних взглядов, а полку любит слишком сильно.", textEn: "A composition of one needle-stem: placed it by the very shelf and smugly walked away. Meet it high up and from afar — the needle dislikes extra glances, and loves the shelf too much." },
  { id: "spr_ikebana_26", kind: "monster", symbol: "🪞", nameRu: "Зеркальная примерка", nameEn: "Mirror Fitting", authorRu: "Зеркальник", authorEn: "Doppelganger", styleRu: "из отражений", styleEn: "from reflections", textRu: "Икебана надела чужой доспех и теперь любуется отражением. Примерка удалась: ваза блестит, стебли — при параде. Не нравится, как смотрит? Не стой между композицией и зеркалом.", textEn: "The ikebana tried on someone else's armor and now admires its reflection. The fitting worked: the vase shines, the stems are parade-ready. Don't like how it looks? Don't stand between the composition and the mirror." },
  { id: "spr_ikebana_27", kind: "monster", symbol: "⚗️", nameRu: "Трижды пересобранная", nameEn: "Rebuilt Three Times", authorRu: "Алхимик", authorEn: "Alchemist", styleRu: "из трансмутаций", styleEn: "from transmutations", textRu: "Композицию собирал трижды: сначала свинец, потом золото, потом снова свинец — стилистика. Иногда в процессе что-то превращается ровно в то же самое, и это тоже опыт. Ваза — философская.", textEn: "Assembled the composition three times: first lead, then gold, then lead again — styling. Sometimes in the process something turns into exactly the same thing, and that's experience too. The vase is philosophical." },
  { id: "spr_ikebana_28", kind: "monster", symbol: "🌀", nameRu: "Телепортировалась на место", nameEn: "Teleported into Place", authorRu: "Нестабильный", authorEn: "Unstable", styleRu: "из ничего", styleEn: "from nothing", textRu: "Пять минут собирался с мыслями — потом щёлкнул пальцами, и икебана уже на новом месте. Композиция на месте, ваза — тоже, а вот где она была минуту назад, не помнит никто. Вирус нестабильности, не иначе.", textEn: "Spent five minutes gathering thoughts — then snapped fingers, and the ikebana was already in a new place. The composition is in place, the vase is too — but where it was a minute ago, nobody remembers. The instability virus, no doubt." },
  { id: "spr_ikebana_29", kind: "monster", symbol: "🦇", nameRu: "Расцветает после укуса", nameEn: "Blooms After a Bite", authorRu: "Вампир", authorEn: "Vampire", styleRu: "из чужой воды", styleEn: "from someone else's water", textRu: "Икебана пьёт воду из соседних ваз и расцветает после каждого ужина. Стебли довольные, ваза полупустая, автор — сыт и вежлив. Гостям налить воды отдельно, а то композиция выпьет раньше всех.", textEn: "The ikebana drinks water from neighboring vases and blooms after every dinner. The stems are content, the vase half-empty, the author fed and polite. Pour water for guests separately, or the composition will drink it all first." },
  { id: "spr_ikebana_30", kind: "monster", symbol: "😤", nameRu: "Помнит каждый стебель", nameEn: "Remembers Every Stem", authorRu: "Мстительный", authorEn: "Vengeful", styleRu: "из обид", styleEn: "from grudges", textRu: "Композицию сложил из обид: каждый стебель подписан, каждый листочек помнит. Даже только что поставленная ветка уже обижена за коллег. Икебана ничего не забывает — ровно до десяти лет мщения.", textEn: "Built the composition from grudges: every stem signed, every leaf remembers. Even the just-placed branch is already offended on its colleagues' behalf. The ikebana forgets nothing — for exactly ten years of revenge." },
  { id: "spr_ikebana_31", kind: "monster", symbol: "🦷", nameRu: "Сломанное — тоже красиво", nameEn: "Broken Is Beautiful Too", authorRu: "Хруст", authorEn: "Trampler", styleRu: "из сломанного", styleEn: "from broken things", textRu: "Икебана собрана из хрустящего: сломанные стебли, треснувшая ваза и характерный звук при каждом взгляде. Наступишь — хрустнет в такт, композиция против ничего не имеет. Вдохновляющий треск прилагается.", textEn: "The ikebana is made of crunchy things: broken stems, a cracked vase and a characteristic sound at every glance. Step on it — it crunches in rhythm, the composition doesn't mind. An inspiring crackle included." },
  { id: "spr_ikebana_32", kind: "monster", symbol: "🧼", nameRu: "Уехала трижды", nameEn: "Slid Away Three Times", authorRu: "Скользкий", authorEn: "Slithering", styleRu: "из мыла и плитки", styleEn: "from soap and tiles", textRu: "Композиция скользкая: ваза уехала трижды, стебли — мыльные, всё держится двумя руками и тихим чавканьем. Плитку под вазой лучше вытереть заранее. Тишина, а композиция уже в другом углу.", textEn: "The composition is slippery: the vase slid away three times, the stems are soapy, everything is held by two hands and a quiet squelch. Better wipe the tiles under the vase in advance. Silence — and the composition is already in another corner." },
  { id: "spr_ikebana_33", kind: "monster", symbol: "🐺", nameRu: "Старший за шкафом", nameEn: "The Eldest by the Cabinet", authorRu: "Альфа", authorEn: "Alpha", styleRu: "из строя", styleEn: "from formation", textRu: "Икебана выстроена по стойке смирно: центр — старший, остальные — приложение при нём. Каждый стебель знает своё место и ревниво следит за соседями. Вазу не трогать: она тут за главную после меня.", textEn: "The ikebana is lined up at attention: the center is the elder, the rest are his entourage. Every stem knows its place and jealously watches the neighbors. Don't touch the vase: around here it's in charge after me." },
  { id: "spr_ikebana_34", kind: "monster", symbol: "🧲", nameRu: "Металлические цветы", nameEn: "Metal Flowers", authorRu: "Магнитный", authorEn: "Magnetic", styleRu: "из железа", styleEn: "from iron", textRu: "Цветы у меня металлические — липнут сами, ваза только для красоты. Композицию держит не клей, а магнитное поле, и все скрепки в ангаре уже в деле. Осторожно: рядом с вазой иголки сами встают по стойке.", textEn: "My flowers are metal — they stick by themselves, the vase is just for beauty. The composition is held not by glue but by a magnetic field, and every paperclip in the hangar is already at work. Careful: near the vase, needles stand at attention on their own." },
  { id: "spr_ikebana_35", kind: "monster", symbol: "💪", nameRu: "Брошена, но стоит", nameEn: "Thrown, but Standing", authorRu: "Брутал", authorEn: "Brute", styleRu: "из метнутого", styleEn: "from the thrown", textRu: "Икебану я тоже швырнул — она встала как влитая. Композиция из метнутого, тяжёлого и уверенного: ваза не пострадала, характер — да. Увернись или лови ещё одну такую же красоту.", textEn: "I threw this ikebana too — it landed as if cast. A composition of the thrown, the heavy and the confident: the vase survived unharmed, the character — less so. Dodge, or catch another beauty just like it." },
  { id: "spr_ikebana_36", kind: "monster", symbol: "🛡️", nameRu: "Бутоны открываются снизу", nameEn: "Buds Open from Below", authorRu: "Панцирник", authorEn: "Shellback", styleRu: "из панциря", styleEn: "from carapace", textRu: "Композицию закрыл панцирем: бутоны открываются строго вверх, снизу, как положено тяжёлому. Ваза глухая, стебли при параде, ничего лишнего не выглядывает. Тяжёлая красота — зато надёжная.", textEn: "Closed the composition with a shell: the buds open strictly upward, from below, as befits the heavy. The vase is deaf, the stems parade-ready, nothing extra peeking out. Heavy beauty — but reliable." },
  { id: "spr_ikebana_37", kind: "monster", symbol: "👄", nameRu: "Одного кусочка не хватает", nameEn: "Missing One Little Piece", authorRu: "Пожиратель", authorEn: "Devourer", styleRu: "из откушенного", styleEn: "from the bitten", textRu: "Икебана собрана из откушенного: одного элемента не хватает — он был вкуснее всех. Ваза с зубами, осторожно, дизайн с аппетитом. Композиция довольна, чего не скажешь о соседе, у которого откусили.", textEn: "The ikebana is built from the bitten-off: one element is missing — it was the tastiest of all. The vase has teeth, careful — design with appetite. The composition is pleased, unlike the neighbor who got bitten." },
  { id: "spr_ikebana_38", kind: "monster", symbol: "⚒️", nameRu: "Тяжёлая", nameEn: "Heavy", authorRu: "Бронелом", authorEn: "Armorbreaker", styleRu: "из тяжёлого", styleEn: "from heavy stuff", textRu: "Композицию отлил из тяжёлого и несгибаемого: весит как плита, стоит как памятник. Ваза под такой красотой только вздыхает. Держи крепче, командир.", textEn: "Cast the composition from heavy and unbending stuff: weighs like a slab, stands like a monument. The vase under such beauty can only sigh. Hold on tight, Commander." },
  { id: "spr_ikebana_39", kind: "monster", symbol: "🎈", nameRu: "Круглый, как я сам", nameEn: "Round, Just Like Me", authorRu: "Бурдюк", authorEn: "Meat Shield", styleRu: "из налитого", styleEn: "from the filled-up", textRu: "Икебана — круглый сосуд, налит до краёв и гордится формой. Стиль — принять всё на себя: воду, взгляды и комплименты соседних горшков. Круглая, как и положено довольной композиции.", textEn: "The ikebana is a round vessel, filled to the brim and proud of its shape. Its style: take everything upon itself — water, glances and compliments from neighboring pots. Round, as a content composition should be." },
  { id: "spr_ikebana_40", kind: "monster", symbol: "👟", nameRu: "Сама убегает", nameEn: "Running Away on Its Own", authorRu: "Бегун", authorEn: "Fleeing", styleRu: "на своих ногах", styleEn: "on its own legs", textRu: "Икебана на стеблях-ногах сама убегает вверх: ещё немного — и композиция смоется с полки без спросу. Поймаешь вовремя — останется украшение, упустишь — останется история. Ваза догоняет, но пока безнадёжно.", textEn: "The ikebana on stem-legs is running away upward all by itself: a little more and the composition will bolt off the shelf without asking. Catch it in time — it stays a decoration; miss it — it stays a story. The vase is chasing, but hopelessly so far." },
  { id: "spr_ikebana_41", kind: "monster", symbol: "⚰️", nameRu: "Душа в золотом бутоне", nameEn: "Soul in a Golden Bud", authorRu: "Лич", authorEn: "Lich", styleRu: "из филактерия", styleEn: "from a phylactery", textRu: "Душу композиция прячет в золотой бутон-филактерий и смотрит на мир очень спокойно. Икебана переживёт пыль, сквозняки и даже следующего владельца ангара. Золотой бутон — главная деталь, остальное — не более чем вечность.", textEn: "The composition hides its soul in a golden phylactery-bud and looks at the world very calmly. The ikebana will outlast dust, drafts and even the hangar's next owner. The golden bud is the main detail; the rest is nothing more than eternity." },
]);
export const SPRING_IKEBANA_IDS = Object.freeze(SPRING_IKEBANAS.map(b => b.id));
const SPRING_IKEBANA_ID_SET = new Set(SPRING_IKEBANA_IDS);

// Finger trails: two by flowering pots, one by found ikebanas.
export const SPRING_TRAILS = Object.freeze([
  { id: 'spr_trail_pollen', symbol: '🌼', metric: 'pots', threshold: 5, nameRu: 'Пыльца', nameEn: 'Pollen' },
  { id: 'spr_trail_petals', symbol: '🌸', metric: 'pots', threshold: 15, nameRu: 'Лепестки по ветру', nameEn: 'Petals on the Wind' },
  { id: 'spr_trail_vine', symbol: '🌺', metric: 'ikebana', threshold: 5, nameRu: 'Икебанная лоза', nameEn: 'Ikebana Vine' },
]);

export function springPotIds() { return new Set(SPRING_POT_ID_SET); }

export function springStageForPot(plantedAtMs, nowMs) {
  if (!Number.isFinite(plantedAtMs)) return SPRING_STAGES[0];
  const now = Number.isFinite(nowMs) ? nowMs : raidNowMs();
  const ageMs = Math.max(0, now - plantedAtMs);
  let stage = SPRING_STAGES[1];
  for (const s of SPRING_STAGES) {
    if (s.minAgeMs !== null && ageMs >= s.minAgeMs) stage = s;
  }
  return stage;
}

export function springIkebanasUnlocked(ids) {
  const found = new Set(ids || []);
  return SPRING_IKEBANAS.filter(b => found.has(b.id));
}

function floweringCount(planted, nowMs) {
  let n = 0;
  for (const id of Object.keys(planted)) {
    if (SPRING_POT_ID_SET.has(id) && springStageForPot(planted[id], nowMs).id === 'flower') n += 1;
  }
  return n;
}

export function springTrailsUnlocked(planted = {}, ikebanaIds = [], nowMs = raidNowMs()) {
  const pots = floweringCount(isRecord(planted) ? planted : {}, nowMs);
  const ikebanas = springIkebanasUnlocked(ikebanaIds).length;
  return SPRING_TRAILS.filter(t => (t.metric === 'pots' ? pots : ikebanas) >= t.threshold);
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validYear(year) {
  return Number.isInteger(year) && year >= 1000 && year <= 9999;
}

// Dates are UTC and windows are half-open. The event stays open until May 1;
// after the voluntary-completion date the collection can be finished early.
// Annual cycles: the spring window (download Feb 26 .. end May 1) lives
// inside one UTC year, so the current cycle is the current UTC year in ANY
// year — the event launches by season forever, no code change per year.
export function springCycleYearAt(nowMs = raidNowMs()) {
  return new Date(nowMs).getUTCFullYear();
}

export function springDates(year) {
  if (!validYear(year)) throw new RangeError('Invalid spring event year');
  return {
    year,
    downloadAt: Date.UTC(year, 1, 26), // lazy preload: one week before eventAt, pack ready by activation day
    eventAt: Date.UTC(year, 2, 5),
    bouquetAt: Date.UTC(year, 2, 8),
    voluntaryCompletionAt: Date.UTC(year, 3, 15),
    eventEndsAt: Date.UTC(year, 4, 1),
  };
}

export function springCalendar(year, nowMs) {
  if (!Number.isFinite(nowMs)) throw new RangeError('Invalid current time');
  const dates = springDates(year);
  let period = 'before_download';
  if (nowMs >= dates.eventEndsAt) period = 'after_event';
  else if (nowMs >= dates.voluntaryCompletionAt) period = 'extended_event';
  else if (nowMs >= dates.eventAt) period = 'event';
  else if (nowMs >= dates.downloadAt) period = 'download_only';

  return {
    ...dates,
    period,
    mayRequestPack: nowMs >= dates.downloadAt && nowMs < dates.eventEndsAt,
    canDropOrCollectLoot: nowMs >= dates.eventAt && nowMs < dates.eventEndsAt,
    canVoluntarilyComplete: nowMs >= dates.voluntaryCompletionAt && nowMs < dates.eventEndsAt,
    isBouquetDay: nowMs >= dates.bouquetAt && nowMs < dates.bouquetAt + DAY_MS,
    ignorePendingLoot: nowMs >= dates.eventEndsAt,
  };
}

export function readSpringProgress(storage) {
  if (!storage || typeof storage.getItem !== 'function') return { ok: false, reason: 'storage_unavailable' };
  let raw;
  try { raw = storage.getItem(SPRING_PROGRESS_KEY); }
  catch (ignored) { return { ok: false, reason: 'storage_unavailable' }; }
  if (raw === null || raw === undefined) return { ok: true, data: { version: PROGRESS_VERSION, years: {} } };
  let data;
  try { data = JSON.parse(raw); }
  catch (ignored) { return { ok: false, reason: 'invalid_progress' }; }
  if (!isRecord(data) || !Number.isInteger(data.version)) return { ok: false, reason: 'invalid_progress' };
  if (!isRecord(data.years)) return { ok: false, reason: 'invalid_progress' };
  if (data.version === 1) {
    // Legacy buckets collected seed IDs without planting times and tracked
    // bouquet milestones; migrated pots count as grown (plantedAt 0).
    for (const yearKey of Object.keys(data.years)) {
      const bucket = data.years[yearKey];
      if (!isRecord(bucket)) continue;
      const planted = isRecord(bucket.planted) ? { ...bucket.planted } : {};
      const collected = Array.isArray(bucket.collected) ? bucket.collected : [];
      for (const id of collected) {
        if (typeof id === 'string' && SPRING_POT_ID_SET.has(id) && !Object.hasOwn(planted, id)) planted[id] = 0;
      }
      const migrated = { ...bucket };
      delete migrated.collected;
      delete migrated.bouquetsShown;
      migrated.planted = planted;
      if (!Array.isArray(migrated.ikebanas)) migrated.ikebanas = [];
      data.years[yearKey] = migrated;
    }
    data.version = PROGRESS_VERSION;
    return { ok: true, data };
  }
  if (data.version !== PROGRESS_VERSION) return { ok: false, reason: 'unsupported_version' };
  return { ok: true, data };
}

function writeSpringProgress(storage, data) {
  if (!storage || typeof storage.setItem !== 'function') return { ok: false, reason: 'storage_unavailable' };
  try { storage.setItem(SPRING_PROGRESS_KEY, JSON.stringify(data)); }
  catch (ignored) { return { ok: false, reason: 'storage_unavailable' }; }
  return { ok: true };
}

function collectionSnapshot(data, year) {
  const key = String(year);
  const hasBucket = Object.hasOwn(data.years, key);
  const bucket = hasBucket ? data.years[key] : null;
  if (hasBucket && !isRecord(bucket)) return null;
  const plantedRaw = bucket && Object.hasOwn(bucket, 'planted') ? bucket.planted : {};
  if (!isRecord(plantedRaw)) return null;
  // Unknown IDs and extra fields are retained verbatim (forward safety);
  // only catalog IDs count toward this year's 20-pot collection.
  const planted = {};
  for (const [id, ts] of Object.entries(plantedRaw)) {
    if (SPRING_POT_ID_SET.has(id) && Number.isFinite(ts)) planted[id] = ts;
  }
  const collected = bucket && Array.isArray(bucket.collected) ? bucket.collected : [];
  for (const id of collected) {
    if (typeof id === 'string' && SPRING_POT_ID_SET.has(id) && !Object.hasOwn(planted, id)) planted[id] = 0;
  }
  const ikebanasRaw = bucket && Object.hasOwn(bucket, 'ikebanas') ? bucket.ikebanas : [];
  if (!Array.isArray(ikebanasRaw) || ikebanasRaw.some(id => typeof id !== 'string')) return null;
  const ikebanaSet = new Set(ikebanasRaw);
  const ikebanaIds = SPRING_IKEBANAS.filter(b => ikebanaSet.has(b.id)).map(b => b.id);
  const ids = SPRING_POT_IDS.filter(id => Object.hasOwn(planted, id));
  return {
    bucket, planted, ids,
    count: ids.length,
    complete: ids.length === SPRING_POT_COUNT,
    ikebanaIds,
    ikebanaCount: ikebanaIds.length,
  };
}

export function readSpringCollection(storage, { year = springCycleYearAt() } = {}) {
  if (!validYear(year)) return { ok: false, reason: 'invalid_year' };
  const progress = readSpringProgress(storage);
  if (!progress.ok) return progress;
  const snapshot = collectionSnapshot(progress.data, year);
  if (!snapshot) return { ok: false, reason: 'invalid_progress' };
  return {
    ok: true,
    count: snapshot.count,
    complete: snapshot.complete,
    collectedIds: snapshot.ids,
    planted: snapshot.planted,
    ikebanaIds: snapshot.ikebanaIds,
    ikebanaCount: snapshot.ikebanaCount,
  };
}

export function readSpringCollectedIds(storage, { year = springCycleYearAt() } = {}) {
  const result = readSpringCollection(storage, { year });
  if (!result.ok) return result;
  return { ok: true, ids: result.collectedIds };
}

// Records a seed only AFTER the game confirms that its board cell was picked
// up. The first planting wins: duplicate seeds never reset the growth clock.
export function recordSpringSeed(storage, { year = springCycleYearAt(), potId, nowMs = raidNowMs() } = {}) {
  if (!validYear(year)) return { ok: false, reason: 'invalid_year' };
  if (typeof potId !== 'string' || !SPRING_POT_ID_SET.has(potId)) return { ok: false, reason: 'unknown_pot' };
  if (!Number.isFinite(nowMs)) return { ok: false, reason: 'invalid_time' };
  const progress = readSpringProgress(storage);
  if (!progress.ok) return progress;
  const snapshot = collectionSnapshot(progress.data, year);
  if (!snapshot) return { ok: false, reason: 'invalid_progress' };
  if (Object.hasOwn(snapshot.planted, potId)) {
    return { ok: true, added: false, count: snapshot.count, complete: snapshot.complete, plantedAt: snapshot.planted[potId] };
  }
  const planted = { ...snapshot.planted, [potId]: nowMs };
  progress.data.years[String(year)] = { ...snapshot.bucket, planted };
  const written = writeSpringProgress(storage, progress.data);
  if (!written.ok) return written;
  const count = snapshot.count + 1;
  return { ok: true, added: true, count, complete: count === SPRING_POT_COUNT, plantedAt: nowMs };
}

export function readSpringIkebanaIds(storage, { year = springCycleYearAt() } = {}) {
  if (!validYear(year)) return { ok: false, reason: 'invalid_year' };
  const progress = readSpringProgress(storage);
  if (!progress.ok) return progress;
  const snapshot = collectionSnapshot(progress.data, year);
  if (!snapshot) return { ok: false, reason: 'invalid_progress' };
  return { ok: true, ids: snapshot.ikebanaIds };
}

// Records a found ikebana (capsule opening is the only legit source; the
// runtime layer decides when a capsule may be opened).
export function recordSpringIkebana(storage, { year = springCycleYearAt(), ikebanaId } = {}) {
  if (!validYear(year)) return { ok: false, reason: 'invalid_year' };
  if (typeof ikebanaId !== 'string' || !SPRING_IKEBANA_ID_SET.has(ikebanaId)) return { ok: false, reason: 'unknown_ikebana' };
  const progress = readSpringProgress(storage);
  if (!progress.ok) return progress;
  const snapshot = collectionSnapshot(progress.data, year);
  if (!snapshot) return { ok: false, reason: 'invalid_progress' };
  if (snapshot.ikebanaIds.includes(ikebanaId)) {
    return { ok: true, added: false, count: snapshot.ikebanaCount };
  }
  const ikebanas = [...snapshot.ikebanaIds, ikebanaId];
  progress.data.years[String(year)] = { ...snapshot.bucket, ikebanas };
  const written = writeSpringProgress(storage, progress.data);
  if (!written.ok) return written;
  return { ok: true, added: true, count: ikebanas.length };
}

// Closing the event early is allowed from the voluntary date, or any time the
// collection is already complete. Records completedAt exactly once.
export function completeSpringEvent(storage, { year = springCycleYearAt(), nowMs = raidNowMs() } = {}) {
  if (!validYear(year)) return { ok: false, reason: 'invalid_year' };
  if (!Number.isFinite(nowMs)) return { ok: false, reason: 'invalid_time' };
  const progress = readSpringProgress(storage);
  if (!progress.ok) return progress;
  const snapshot = collectionSnapshot(progress.data, year);
  if (!snapshot) return { ok: false, reason: 'invalid_progress' };
  const existing = snapshot.bucket && Object.hasOwn(snapshot.bucket, 'completedAt') ? snapshot.bucket.completedAt : null;
  if (existing !== null && existing !== undefined) return { ok: true, alreadyCompleted: true, completedAt: existing };
  if (!snapshot.complete && !springCalendar(year, nowMs).canVoluntarilyComplete) {
    return { ok: false, reason: 'too_early' };
  }
  progress.data.years[String(year)] = { ...snapshot.bucket, completedAt: nowMs };
  const written = writeSpringProgress(storage, progress.data);
  if (!written.ok) return written;
  return { ok: true, alreadyCompleted: false, completedAt: nowMs };
}

// --- Debug seeding (the debug gate itself lives in dev_clock.js) ---

// The dev slider mirrors the mockup sim number: flowering pots.
export function readDevSpringProgress(storage) {
  const result = readSpringCollection(storage, { year: springCycleYearAt() });
  if (!result.ok) return { pots: 0 };
  return { pots: floweringCount(result.planted, raidNowMs()) };
}

// Seeds like the mockup sim at the same number: the first `pots` pots are in
// flower, the next one is a fresh seed, the one after is a day-old sprout.
export function applyDevSpringProgress(storage, { pots = 0 } = {}) {
  if (!isDevToolsEnabled()) return { ok: false, reason: 'dev_disabled' };
  if (!storage || typeof storage.setItem !== 'function') return { ok: false, reason: 'storage_unavailable' };
  const want = Math.max(0, Math.min(SPRING_POT_COUNT, Math.trunc(Number(pots) || 0)));
  const progress = readSpringProgress(storage);
  if (!progress.ok) return progress;
  const now = raidNowMs();
  const bucket = { ...(isRecord(progress.data.years[String(springCycleYearAt())]) ? progress.data.years[String(springCycleYearAt())] : {}) };
  const planted = {};
  SPRING_POTS.forEach((pot, idx) => {
    if (idx < want) planted[pot.id] = now - 3 * DAY_MS;
  });
  bucket.planted = planted;
  delete bucket.collected;
  delete bucket.bouquetsShown;
  delete bucket.completedAt;
  progress.data.years[String(springCycleYearAt())] = bucket;
  const written = writeSpringProgress(storage, progress.data);
  if (!written.ok) return written;
  return { ok: true, pots: want };
}
