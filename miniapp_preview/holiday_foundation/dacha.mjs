// Hangar Dacha event calendar and profile-scoped progress helpers
// ("Дачный сезон"). A monster knocks out the mangal — the guaranteed first
// artifact; pilots build a dacha around it inside the hangar and improvise
// 20 props from elemental portal loot (4 elements x 5). After the full
// catalog, plain board loot continues: one marinade recipe from each
// special monster (31) and one campfire tale from each pilot (10). The
// artificial sun above the plot ignites from seasonal battle statistics in
// this bucket, exactly like the tree garlands. Dates are UTC and windows
// are half-open, mirroring holiday_foundation/spring.mjs: the calendar
// describes windows only — drop/pickup gating lives in the runtime layer.
// Artwork and music ship in a hosted pack (v1). See NEXT_EVENT_PLAN.md.
import { isDevToolsEnabled, raidNowMs } from '../src/dev_clock.js';

export const DACHA_PROGRESS_KEY = 'raid:dacha:v1';
export const DACHA_ITEM_COUNT = 20;
export const DACHA_REGIONS = Object.freeze(['fire', 'air', 'earth', 'water']);

const PROGRESS_VERSION = 1;

// The approved catalog (owner, 2026-12-23): 4 elements x 5 props improvised
// from that element's portal loot. Catalog order is by element; dev seeding
// plants an exact prefix.
export const DACHA_ITEMS = Object.freeze([
  { id: 'dac_fire_embers', region: 'fire', glyph: '🌋', nameRu: 'Угли-осколки магмы', nameEn: 'Magma Shard Embers' },
  { id: 'dac_fire_grate', region: 'fire', glyph: '♨️', nameRu: 'Решётка из базальта', nameEn: 'Basalt Grill Grate' },
  { id: 'dac_fire_skewers', region: 'fire', glyph: '🍢', nameRu: 'Шампуры из обсидиана', nameEn: 'Obsidian Skewers' },
  { id: 'dac_fire_moss', region: 'fire', glyph: '🌿', nameRu: 'Огненный мох для розжига', nameEn: 'Fire Moss Tinder' },
  { id: 'dac_fire_kettle', region: 'fire', glyph: '🫖', nameRu: 'Чайник «Кипятило»', nameEn: '“Boil-Quick” Kettle' },
  { id: 'dac_air_bellows', region: 'air', glyph: '🌬️', nameRu: 'Мехи ручные', nameEn: 'Hand Bellows' },
  { id: 'dac_air_fan', region: 'air', glyph: '🌀', nameRu: 'Вентилятор-ветряк', nameEn: 'Windmill Fan' },
  { id: 'dac_air_sail', region: 'air', glyph: '⛵', nameRu: 'Парус-навес', nameEn: 'Sail Awning' },
  { id: 'dac_air_hammock', region: 'air', glyph: '🌤️', nameRu: 'Гамак из облачного пуха', nameEn: 'Cloud-Down Hammock' },
  { id: 'dac_air_pipe', region: 'air', glyph: '🪈', nameRu: 'Труба-тяга', nameEn: 'Draft Pipe' },
  { id: 'dac_earth_beds', region: 'earth', glyph: '🪴', nameRu: 'Грядки в ящиках', nameEn: 'Garden Beds in Crates' },
  { id: 'dac_earth_table', region: 'earth', glyph: '🪵', nameRu: 'Стол из спила дерева', nameEn: 'Saw-Cut Wooden Table' },
  { id: 'dac_earth_chairs', region: 'earth', glyph: '🪑', nameRu: 'Стулья из корней', nameEn: 'Root Chairs' },
  { id: 'dac_earth_hearth', region: 'earth', glyph: '🔥', nameRu: 'Очаг-кольцо из булыжника', nameEn: 'Boulder Ring Hearth' },
  { id: 'dac_earth_wood', region: 'earth', glyph: '🪵', nameRu: 'Дрова', nameEn: 'Firewood Pile' },
  { id: 'dac_water_barrel', region: 'water', glyph: '🛢️', nameRu: 'Бочка талой воды', nameEn: 'Meltwater Barrel' },
  { id: 'dac_water_icebox', region: 'water', glyph: '🧊', nameRu: 'Ледяной ящик', nameEn: 'Ice Chest' },
  { id: 'dac_water_washer', region: 'water', glyph: '🚰', nameRu: 'Рукомойник магитех', nameEn: 'Magitech Washstand' },
  { id: 'dac_water_kvass', region: 'water', glyph: '🍺', nameRu: 'Запас кваса', nameEn: 'Kvass Reserve' },
  { id: 'dac_water_cucumbers', region: 'water', glyph: '🥒', nameRu: 'Кадушка огурцов', nameEn: 'Cucumber Tub' },
]);
export const DACHA_ITEM_IDS = Object.freeze(DACHA_ITEMS.map(item => item.id));
const DACHA_ITEM_SET = new Set(DACHA_ITEM_IDS);

// Secondary catalogs (owner model, 2026-12-23): one marinade recipe from
// EACH special monster (types 2..32) and one campfire tale from EACH pilot
// (10 classes; pilotId is the gameplay class id, author is its pilot persona
// name — adventurer is the Mercenary, barbarian the Assault, and so on).
export const DACHA_RECIPES = Object.freeze([
  { id: 'dac_recipe_02', monsterType: 2, symbol: '🌵', monsterRu: 'Колючка', monsterEn: 'Spiky', nameRu: 'Маринад «Ёж противный»', nameEn: '“Nasty Hedgehog” Marinade', textRu: 'Шипы убрали аккуратно, дальше — соль, чеснок и уважение к расстоянию. Мясо маринуется, пока Колючка не перестанет смотреть: обычно час. Подавать подальше от веток. Остроту не измеряем — Колючка измеряет сама, уколом.', textEn: 'Thorns removed carefully, then salt, garlic and respect for distance. The meat marinades until Spiky stops staring: usually an hour. Serve well away from branches. Heat is not measured — Spiky measures it herself, by prick.' },
  { id: 'dac_recipe_03', monsterType: 3, symbol: '🪙', monsterRu: 'Золотой', monsterEn: 'Golden', nameRu: 'Маринад «Заплати и ешь»', nameEn: '“Pay and Eat” Marinade', textRu: 'Секрет прост: мясо сначала покупают, потом маринуют. Горчица, мёд и монета в маринаде «на сдачу» — Золотой клянётся, что так вкуснее и выгоднее. Шашлык выходит дорогой, блестящий и очень довольный собой.', textEn: 'The secret is simple: buy the meat first, then marinade it. Mustard, honey and a coin in the marinade “for luck” — Golden swears it tastes better and pays off. The shashlik comes out expensive, shiny and very pleased with itself.' },
  { id: 'dac_recipe_04', monsterType: 4, symbol: '🩹', monsterRu: 'Знахарь', monsterEn: 'Healer', nameRu: 'Маринад «Лечит и кормит»', nameEn: '“Heals and Feeds” Marinade', textRu: 'Травы, хмель, лук — и ни одного больного рядом. Знахарь маринует мясо до состояния «пациент здоров до первого кусочка». Если шашлык дымится слишком сильно — это не дым, это благовоние.', textEn: 'Herbs, hops, onion — and not one patient nearby. Healer marinades the meat until it is “healthy until the first bite”. If the shashlik smokes too much, that is not smoke, that is incense.' },
  { id: 'dac_recipe_05', monsterType: 5, symbol: '👀', monsterRu: 'Невидимый', monsterEn: 'Invisible', nameRu: 'Маринад «Его нет»', nameEn: '“He Isn’t There” Marinade', textRu: 'Рецепт найти трудно: автор маринует то, чего не видно. Мясо, лук, специи — всё как обычно, только повар отсутствует, а шашлык получается. Едят все, автора не зовёт никто: он есть, простоpolicy of privacy.', textEn: 'Hard to find the recipe: the author marinades what cannot be seen. Meat, onion, spices — all as usual, only the cook is absent, yet the shashlik turns out fine. Everyone eats; nobody calls the author: he is there, just with a privacy policy.' },
  { id: 'dac_recipe_06', monsterType: 6, symbol: '🧪', monsterRu: 'Кислотный', monsterEn: 'Acidic', nameRu: 'Маринад «Проело»', nameEn: '“It Ate Through” Marinade', textRu: 'Лимонный сок, киви и четыре минуты — мясо растворяется быстрее, чем Кислотный успевает сказать «осторожно». Держать маринад в железных мисках категорически нельзя: миски потом грустные и дырявые. Шашлык нежный, как обещано, и чуть агрессивный.', textEn: 'Lemon juice, kiwi and four minutes — the meat dissolves faster than Acidic can say “careful”. Never keep this marinade in metal bowls: the bowls end up sad and holey. The shashlik is tender, as promised, and slightly aggressive.' },
  { id: 'dac_recipe_07', monsterType: 7, symbol: '🌋', monsterRu: 'Огненный', monsterEn: 'Flaming', nameRu: 'Маринад «Не тушить»', nameEn: '“Do Not Extinguish” Marinade', textRu: 'Перец, паприка и собственная уверенность Огненного. Мясо горит ровно столько, сколько нужно: автор следит, чтобы не перегорело, потому что перегоревшее он съедает сам, профилактически. Готово, когда дым пахнет честностью.', textEn: 'Pepper, paprika and Flaming’s own confidence. The meat burns exactly as long as it should: the author watches it never burn through, because anything burnt he eats himself, preventively. Done when the smoke smells of honesty.' },
  { id: 'dac_recipe_08', monsterType: 8, symbol: '❄️', monsterRu: 'Стужа', monsterEn: 'Freezing', nameRu: 'Маринад «Ледяное спокойствие»', nameEn: '“Frozen Calm” Marinade', textRu: 'Мясо маринуют на холоде: соль, снег и тишина ангара. Стужа говорит, что при минус пяти специи работают лучше, а спорщики за столом зевают и мирятся. Шашлык получается спокойный, плотный и немного молчаливый.', textEn: 'Meat marinades in the cold: salt, snow and hangar silence. Freezing says spices work better at minus five, and table arguers yawn and make peace. The shashlik comes out calm, dense and a little quiet.' },
  { id: 'dac_recipe_09', monsterType: 9, symbol: '☠️', monsterRu: 'Отравленный', monsterEn: 'Poisonous', nameRu: 'Маринад «Одна капля — и сказка»', nameEn: '“One Drop and Fairytale” Marinade', textRu: 'Одна капля — и сказка, две — и уже не сказка, а отчёт. Отравленный кладёт ровно одну, смотрит, как пилоты считают капли вслух, и доволен. Мясо выходит пряное и очень осторожное в общении.', textEn: 'One drop and it’s a fairytale, two and it’s a report. Poisonous adds exactly one, watches the pilots count drops out loud, and is pleased. The meat comes out spicy and very careful in company.' },
  { id: 'dac_recipe_10', monsterType: 10, symbol: '💣', monsterRu: 'Подрывник', monsterEn: 'Bomber', nameRu: 'Маринад «Взрыв вкуса»', nameEn: '“Flavor Blast” Marinade', textRu: 'Взрыв вкуса: перец чили, чеснок и парный удар луком. Подрывник отмеряет специи криком «огонь!» — и все отпрыгивают, а маринад работает. Готово за час; хлопок в конце — это пробка, а не шашлык.', textEn: 'A flavor blast: chili, garlic and a double hit of onion. Bomber measures spices by shouting “fire!” — everyone jumps back, and the marinade works. Ready in an hour; the pop at the end is a cork, not the shashlik.' },
  { id: 'dac_recipe_11', monsterType: 11, symbol: '👁️', monsterRu: 'Наблюдатель', monsterEn: 'Overseer', nameRu: 'Маринад «Под надзором»', nameEn: '“Under Supervision” Marinade', textRu: 'Каждую минуту маринада кто-то смотрит. Наблюдатель записывает время, температуру и взгляды пилотов: «взгляд жадный — добавить соли». Мясо выходит дисциплинированное, ровное, как на параде, и очень хорошо прожаренное по журналу.', textEn: 'Someone watches every minute of the marinade. Overseer logs time, temperature and pilot glances: “greedy look — add salt”. The meat comes out disciplined, even as on parade, and very well grilled according to the journal.' },
  { id: 'dac_recipe_12', symbol: '🫧', monsterType: 12, monsterRu: 'Едкий', monsterEn: 'Corrosive', nameRu: 'Маринад «Съело миску»', nameEn: '“Ate the Bowl” Marinade', textRu: 'Маринад настолько едкий, что миску после него хоронят с почестями. Уксус, лимон и характер Едкого: мясо мягкое, пилоты осторожные, миска — героиня. Подавать на обычной тарелке, она переживёт.', textEn: 'The marinade is so caustic the bowl gets a ceremonial burial afterwards. Vinegar, lemon and Corrosive’s character: the meat is tender, the pilots careful, the bowl a heroine. Serve on a normal plate — it will survive.' },
  { id: 'dac_recipe_13', monsterType: 13, symbol: '💰', monsterRu: 'Вор', monsterEn: 'Thief', nameRu: 'Маринад «Чужой, но вкусно»', nameEn: '“Someone Else’s, But Tasty” Marinade', textRu: 'Лучший маринад — чужой: Вор честно признаётся, что рецепт унесён со стола соседа в ангаре ещё в прошлом году. Соль, перец, лук и лёгкое чувство собственности у всех, кто ест. Шашлык исчезает быстрее, чем появляется.', textEn: 'The best marinade is someone else’s: Thief honestly admits the recipe was lifted from a neighbor’s table last year. Salt, pepper, onion and a slight sense of ownership in everyone eating. The shashlik vanishes faster than it appears.' },
  { id: 'dac_recipe_14', monsterType: 14, symbol: '🎲', monsterRu: 'Хаотический', monsterEn: 'Chaotic', nameRu: 'Маринад «Как получится»', nameEn: '“Whatever Happens” Marinade', textRu: 'Специи выбирает кубик: сколько выпало гранул — столько и сыплют. Один раз выпало «всё кругом», и вышло отлично; другой — «ничего», и тоже вышло. Хаотический доволен любым исходом: маринад честный, хаос домашний.', textEn: 'A dice chooses the spices: however many grains it rolls, that’s how many go in. Once it rolled “everything around” and it was great; another time “nothing”, and that was fine too. Chaotic is happy with any outcome: honest marinade, homemade chaos.' },
  { id: 'dac_recipe_15', monsterType: 15, symbol: '🌑', monsterRu: 'Антимаг', monsterEn: 'Antimage', nameRu: 'Маринад «Без магии»', nameEn: '“No Magic” Marinade', textRu: 'Никакой магии: соль, лук, вода и время. Антимаг запретил даже магические специи и лично проверил, что маринад не светится. Вкус простой, честный, как хорошо вымытая сковорода. Маги в ангаре ворчат — и едят.', textEn: 'No magic at all: salt, onion, water and time. Antimage banned even magical spices and personally checked the marinade doesn’t glow. The taste is simple and honest, like a well-washed pan. The mages grumble — and eat.' },
  { id: 'dac_recipe_16', monsterType: 16, symbol: '🗡️', monsterRu: 'Ассасин', monsterEn: 'Assassin', nameRu: 'Маринад «Тихо и точно»', nameEn: '“Quiet and Precise” Marinade', textRu: 'Мясо режут тонко, маринуют быстро и бесшумно: ни одного лишнего звука, ни одной лишней капли. Ассасин появляется, ставит шампур и исчезает до того, как остальные успевают сказать «вкусно». Готовность проверяется по тишине.', textEn: 'Meat sliced thin, marinaded fast and silent: not one extra sound, not one extra drop. Assassin appears, plants the skewer and vanishes before the others can say “delicious”. Readiness is checked by silence.' },
  { id: 'dac_recipe_17', monsterType: 17, symbol: '🪞', monsterRu: 'Зеркальник', monsterEn: 'Doppelganger', nameRu: 'Маринад «Как у соседа»', nameEn: '“Just Like the Neighbor’s” Marinade', textRu: 'Зеркальник пробует маринад соседа, смотрит в зеркало — и повторяет точь-в-точь, включая соль на рукаве. Вкус выходит образцовый: соседу завидно, Зеркальник доволен, зеркало согласно. Второй заход — уже со своим лицом.', textEn: 'Doppelganger tastes the neighbor’s marinade, looks in the mirror — and repeats it exactly, down to the salt on the sleeve. The taste comes out exemplary: the neighbor is jealous, Doppelganger pleased, the mirror agrees. The second batch already wears his own face.' },
  { id: 'dac_recipe_18', monsterType: 18, symbol: '⚗️', monsterRu: 'Алхимик', monsterEn: 'Alchemist', nameRu: 'Маринад «Трижды пересобранный»', nameEn: '“Rebuilt Three Times” Marinade', textRu: 'Маринад собирают трижды: сначала свинец специй, потом золото вкуса, потом снова свинец — для характера. Алхимик записывает формулы на шампуре и утверждает, что мясо превращается ровно в шашлык. Иногда — в золото. Тоже съедобно.', textEn: 'The marinade is assembled three times: first lead of spices, then gold of taste, then lead again — for character. Alchemist writes formulas on the skewer and claims the meat transmutes into exactly shashlik. Sometimes into gold. Also edible.' },
  { id: 'dac_recipe_19', monsterType: 19, symbol: '🌀', monsterRu: 'Нестабильный', monsterEn: 'Unstable', nameRu: 'Маринад «Был — и нет»', nameEn: '“Was Here — Gone” Marinade', textRu: 'Маринад телепортируется по мискам: только поставил — уже в другой. Нестабильный ловит его сетью, заметно доволен погоней и в итоге добивается вкуса прыжками между тарелками. Шашлык подают в движении, как фишку заведения.', textEn: 'The marinade teleports between bowls: just set it down — it’s already elsewhere. Unstable catches it with a net, visibly enjoys the chase and settles the taste by leaping between plates. Shashlik is served on the move, like a house specialty.' },
  { id: 'dac_recipe_20', monsterType: 20, symbol: '🦇', monsterRu: 'Вампир', monsterEn: 'Vampire', nameRu: 'Маринад «После заката»', nameEn: '“After Sunset” Marinade', textRu: 'Маринад готовят только после заката: специи, лук и лёгкий чесночный акцент — специально, чтобы Вампир не ел втихаря. Он ест. Громче всех хвалит мясо и утверждает, что это лучшая кровь... то есть сок. Сок. Маринадный.', textEn: 'The marinade is made only after sunset: spices, onion and a light garlic accent — on purpose, so Vampire doesn’t snack in secret. He snacks. He praises the meat loudest of all and claims it’s the finest blood... juice. Marinade juice.' },
  { id: 'dac_recipe_21', monsterType: 21, symbol: '😤', monsterRu: 'Мстительный', monsterEn: 'Vengeful', nameRu: 'Маринад «Помнит всё»', nameEn: '“Remembers Everything” Marinade', textRu: 'Каждый кусок подписан: этот — за соль в прошлый раз, этот — за дым в лицо. Маринад копит обиды по графе и отдаёт вкусом: остро, зло и очень по делу. Пилоты едят молча и вежливо — рецепт помнит, кто подливал уксус.', textEn: 'Every piece is signed: this one for last time’s salt, this one for smoke in the face. The marinade tallies grievances and pays back in flavor: sharp, spiteful and right on point. The pilots eat quietly and politely — the recipe remembers who added vinegar.' },
  { id: 'dac_recipe_22', monsterType: 22, symbol: '🦷', monsterRu: 'Хруст', monsterEn: 'Trampler', nameRu: 'Маринад «С хрустом»', nameEn: '“With a Crunch” Marinade', textRu: 'Лук нарезают так, чтобы хрустело, мясо — чтобы жевалось с характером. Хруст следит за звуком каждого кусочка: без хруста шашлык не засчитывается. Подают с торжественным треском — ангар аплодирует, держась за челюсти.', textEn: 'Onion is cut to crunch, meat to chew with character. Trampler watches the sound of every piece: no crunch, no credit. Served with a ceremonial crackle — the hangar applauds, holding its jaws.' },
  { id: 'dac_recipe_23', monsterType: 23, symbol: '🧼', monsterRu: 'Скользкий', monsterEn: 'Slithering', nameRu: 'Маринад «Не удержать»', nameEn: '“Can’t Hold It” Marinade', textRu: 'Маринад скользкий: мясо выскальзывает из рук, миска уезжает, повар делает вид, что так задумано. Скользкий заявляет, что скользкость — это сочность по-нашему. Пойманный кусок едят, не глядя: ещё уедет.', textEn: 'The marinade is slippery: meat slides out of hands, the bowl drives away, the cook pretends it was planned. Slithering declares slipperiness is juiciness our way. A caught piece is eaten without looking: it might still escape.' },
  { id: 'dac_recipe_24', monsterType: 24, symbol: '🐺', monsterRu: 'Альфа', monsterEn: 'Alpha', nameRu: 'Маринад «Главный за столом»', nameEn: '“Head of the Table” Marinade', textRu: 'Сначала маринуют мясо главного: лучший кусок, лучшая соль, первое слово за столом. Порядок простой и строгий, нарушителей Альфа вежливо отправляет за нарушителями помладше. Шашлык выходит по стойке смирно и очень вкусный.', textEn: 'The boss’s meat marinades first: best piece, best salt, first word at the table. The order is simple and strict; Alpha politely sends rule-breakers after the younger ones. The shashlik comes out at attention and very tasty.' },
  { id: 'dac_recipe_25', monsterType: 25, symbol: '🧲', monsterRu: 'Магнитный', monsterEn: 'Magnetic', nameRu: 'Маринад «Прилипает всё»', nameEn: '“Everything Sticks” Marinade', textRu: 'Специи липнут к мясу сами и держатся мёртво: Магнитный проверял — оторвать можно только вместе с шампуром. Вкус собирается со всего ангара: щепотка тут, крошка там — и готово. Гости прилипают к столу до конца ужина.', textEn: 'Spices stick to the meat by themselves and hold tight: Magnetic checked — they come off only together with the skewer. Flavor gathers from all over the hangar: a pinch here, a crumb there — done. Guests stick to the table until dinner’s end.' },
  { id: 'dac_recipe_26', monsterType: 26, symbol: '💪', monsterRu: 'Брутал', monsterEn: 'Brute', nameRu: 'Маринад «По-крупному»', nameEn: '“Going Big” Marinade', textRu: 'Брутал не маринует мелко: куски — с кулачок, лук — кольцами как браслеты, перец — ведром. Маринад держится на честном весе и уверенности. Готово, когда шампур гнётся под тяжестью и Брутал кивает: «вот теперь по-нашему».', textEn: 'Brute doesn’t marinade small: chunks fist-sized, onion in rings like bracelets, pepper by the bucket. The marinade holds on honest weight and confidence. Done when the skewer bends under the load and Brute nods: “now that’s ours”.' },
  { id: 'dac_recipe_27', monsterType: 27, symbol: '🛡️', monsterRu: 'Панцирник', monsterEn: 'Shellback', nameRu: 'Маринад «Под панцирем»', nameEn: '“Under the Shell” Marinade', textRu: 'Мясо маринуют под «панцирем» из лука и специй: плотно, глухо, сверху — ни одной щёлки. Панцирник заявляет, что вкус внутри зреет надёжно, как под бронёй. Открывают торжественно, как люк: внутри — сок и тишина.', textEn: 'Meat marinades under a “shell” of onion and spices: tight, deaf, no slit on top. Shellback declares the flavor ripens inside reliably, as under armor. Opened ceremonially, like a hatch: inside — juice and silence.' },
  { id: 'dac_recipe_28', monsterType: 28, symbol: '👄', monsterRu: 'Пожиратель', monsterEn: 'Devourer', nameRu: 'Маринад «Осторожно, зубы»', nameEn: '“Mind the Teeth” Marinade', textRu: 'Пожиратель маринует быстро, потому что долго не умеет: мясо исчезает из маринада раньше срока, честно признаётся и просит добавку. Рецепт — соль, лук и аппетит автора. Подавать осторожно: повар рядом и голоден.', textEn: 'Devourer marinades fast because he can’t do long: the meat vanishes from the marinade ahead of schedule, he confesses honestly and asks for seconds. The recipe is salt, onion and the author’s appetite. Serve carefully: the cook is nearby and hungry.' },
  { id: 'dac_recipe_29', monsterType: 29, symbol: '⚒️', monsterRu: 'Бронелом', monsterEn: 'Armorbreaker', nameRu: 'Маринад «Пробивает всё»', nameEn: '“Breaks Through Anything” Marinade', textRu: 'Маринад пробивает всё: лук, перец и характер Бронелома проходят в мясо без стука и визы. Вкус плотный, уверенный, как удар по броне. Готовность определяют пробой на прочность: вилка заходит — значит, сдалась.', textEn: 'The marinade breaks through everything: onion, pepper and Armorbreaker’s character enter the meat without knocking or visas. The taste is dense and confident, like a hit on armor. Readiness is tested for strength: fork goes in — it surrendered.' },
  { id: 'dac_recipe_30', monsterType: 30, symbol: '🎈', monsterRu: 'Бурдюк', monsterEn: 'Meat Shield', nameRu: 'Маринад «Наливай»', nameEn: '“Pour It In” Marinade', textRu: 'Маринад наливают, а не кладут: полный сосуд, до краёв, как сам Бурдюк к ужину. Специи плавают, мясо тонет и всплывает довольное. На вкус — щедро и кругло. Лишнее Бурдюк допивает из миски, чтобы не пропадало.', textEn: 'The marinade is poured, not placed: a full vessel, to the brim, like Meat Shield himself before dinner. Spices float, meat sinks and surfaces content. The taste is generous and round. Leftovers Meat Shield drinks from the bowl, so nothing goes to waste.' },
  { id: 'dac_recipe_31', monsterType: 31, symbol: '🏃', monsterRu: 'Бегун', monsterEn: 'Fleeing', nameRu: 'Маринад «На бегу»', nameEn: '“On the Run” Marinade', textRu: 'Маринад делают на бегу: мясо, соль, лук — и уже жарят, пока Бегун не умчался с миской на второй круг. Успевают всегда: Бегун медленным не бывает. Шашлык горячий, быстрый и слегка запыхавшийся от счастья.', textEn: 'The marinade is made on the run: meat, salt, onion — and already grilling before Fleeing dashes off with the bowl for a second lap. They always make it: Fleeing is never slow. The shashlik is hot, fast and slightly breathless with happiness.' },
  { id: 'dac_recipe_32', monsterType: 32, symbol: '⚰️', monsterRu: 'Лич', monsterEn: 'Lich', nameRu: 'Маринад «Вечный»', nameEn: '“Eternal” Marinade', textRu: 'Рецепт Лич хранит в филактерии: соль, травы и время — очень много времени. Маринад душу не продаёт, а мясо делает мягким, как шёпот из склепа. Вкус переживёт пыль, сквозняки и следующего владельца ангара. Подавать вежливо и не спеша: вечность не любит суеты.', textEn: 'Lich keeps the recipe in his phylactery: salt, herbs and time — a great deal of time. The marinade doesn’t sell souls, but makes meat tender as a whisper from a crypt. The taste will outlast dust, drafts and the hangar’s next owner. Serve politely and unhurriedly: eternity dislikes fuss.' },
]);
export const DACHA_RECIPE_IDS = Object.freeze(DACHA_RECIPES.map(entry => entry.id));
const DACHA_RECIPE_SET = new Set(DACHA_RECIPE_IDS);
const DACHA_RECIPE_BY_MONSTER = new Map(DACHA_RECIPES.map(entry => [entry.monsterType, entry]));

export function dachaRecipeForMonster(monsterType) {
  return DACHA_RECIPE_BY_MONSTER.get(Number(monsterType)) || null;
}

export const DACHA_TALES = Object.freeze([
  { id: 'dac_tale_mercenary', pilotId: 'adventurer', symbol: '🫖', authorRu: 'Наёмник (Дед)', authorEn: 'Mercenary (Old Man)', nameRu: 'Как мы чинили мангал проволокой', nameEn: 'How We Fixed the Grill with Wire', textRu: 'Мангал привезли однажды, а собрали за три года — проволокой, упрямством и одним сердитым словом. Теперь он держит огонь лучше заводских и пахнет дымком, как старый друг. Кто говорит «купите новый» — тот не знает Деда.', textEn: 'The grill was brought once and assembled over three years — with wire, stubbornness and one angry word. Now it holds fire better than factory ones and smells of smoke like an old friend. Whoever says “buy a new one” doesn’t know the Old Man.' },
  { id: 'dac_tale_assault', pilotId: 'barbarian', symbol: '🏃', authorRu: 'Штурмовик', authorEn: 'Assault', nameRu: 'Шашлык с разбегу', nameEn: 'Shashlik at Full Sprint', textRu: 'Разбежался, насадил мясо, долетел до мангала — шашлык готов раньше, чем остальные поняли, что обедали. Секрет штурмовика: не ждать, пока угли «прогорят», а жарить на честном огне и бежать дальше. Успел — молодец. Не успел — всё равно молодец, просто голодный.', textEn: 'Sprinted, skewered the meat, flew to the grill — shashlik ready before the others realized it was lunch. Assault’s secret: don’t wait for coals to “settle”, grill over honest flame and run on. Made it — well done. Didn’t — still well done, just hungry.' },
  { id: 'dac_tale_tactician', pilotId: 'mage', symbol: '♟️', authorRu: 'Тактик', authorEn: 'Tactician', nameRu: 'План шашлыка на 95,3%', nameEn: 'The 95.3% Shashlik Plan', textRu: 'Сначала расчёт: мясо пополам, угли по ветру, гости по местам. Потом 95,3% успеха — и шашлык готов по графику, минута в минуту. Остальные 4,7% — сюрприз, который Тактик лично внесла в план пунктом «непредвиденный восторг».', textEn: 'First the calculation: meat halved, coals by the wind, guests by seats. Then 95.3% success — and the shashlik is ready on schedule, minute to minute. The remaining 4.7% is a surprise Tactician personally added to the plan as “unforeseen delight”.' },
  { id: 'dac_tale_biochemist', pilotId: 'ranger', symbol: '🧪', authorRu: 'Биохимик', authorEn: 'Biochemist', nameRu: 'Культура шипит — маринад готов', nameEn: 'The Culture Fizzes — Marinade Ready', textRu: 'Маринад у Биохимика шипит в склянках: культура, которую не трясти, следит за вкусом точнее любого повара. Если шипит ровно — мясо идеальное; если шипит хитро — добавить соли. Лаборатория одобряет ужин и просит добавки.', textEn: 'Biochemist’s marinade fizzes in flasks: a culture you must not shake judges taste better than any cook. Fizzing evenly means perfect meat; fizzing slyly means add salt. The laboratory approves dinner and asks for seconds.' },
  { id: 'dac_tale_quartermaster', pilotId: 'rogue', symbol: '🧾', authorRu: 'Снабженец', authorEn: 'Quartermaster', nameRu: 'Шашлык строго по описи', nameEn: 'Shashlik Strictly by Inventory', textRu: 'Списал мясо по накладной, лук — по описи, угли — по остатку на складе. Четвёртый шампур не числится, но наличествует — его и ставим в центр. Всё сходится, кроме четвёртого шампура, но он того стоил. Опись прилагается к ужину.', textEn: 'Meat written off by invoice, onion by inventory, coals by warehouse remainder. The fourth skewer isn’t on any list, but it exists — so it goes in the center. Everything adds up except the fourth skewer, but it was worth it. Inventory attached to dinner.' },
  { id: 'dac_tale_thermite', pilotId: 'paladin', symbol: '♨️', authorRu: 'Термит', authorEn: 'Thermite', nameRu: 'Палить — это дизайн', nameEn: 'Burning Is the Design', textRu: 'Термит жарит до знака «подпалено по кругу» и называет это дизайном. Если пахнет сильнее обычного — композиция... то есть шашлык ещё шикарно уцелел. Гости сначала кашляют, потом просят рецепт и ещё кусочек. Подпись автора — дымок.', textEn: 'Thermite grills to a “singed all around” finish and calls it design. If it smells stronger than usual, the composition... the shashlik survived splendidly. Guests cough first, then ask for the recipe and one more piece. The author’s signature is the smoke.' },
  { id: 'dac_tale_survivalist', pilotId: 'priest', symbol: '🩹', authorRu: 'Выживальщик', authorEn: 'Survivalist', nameRu: 'Третий мангал — в запас', nameEn: 'Third Grill, Just in Case', textRu: 'У Выживальщика три мангала: первый жарит, второй греет, третий — на всякий случай. Шашлык из запасного выходит ничуть не хуже: проверено. Банка из-под тушёнки вместо миски — свежая и почти новая. Пригодится — сказал он про всё подряд и был прав.', textEn: 'Survivalist has three grills: the first fries, the second warms, the third is just in case. Shashlik from the spare is no worse: tested. A stew tin instead of a bowl — fresh and almost new. “Might come in handy,” he said about absolutely everything, and he was right.' },
  { id: 'dac_tale_armorer', pilotId: 'raider', symbol: '🛡️', authorRu: 'Бронник', authorEn: 'Armorer', nameRu: 'Шашлык по-крупному', nameEn: 'Going Big', textRu: 'Бронник маринует по-крупному: десятый кусок — на всякий случай, для пафоса. Маринад тяжелее самого мяса — это нормально, это вес. Гости сначала удивляются объёму, потом молча едят второй шампур. Мелочиться на три кусочка — не её профиль.', textEn: 'Armorer marinades big: the tenth piece is just in case, for grandeur. The marinade outweighs the meat itself — that’s normal, that’s weight. Guests first marvel at the volume, then silently eat a second skewer. Pinching pennies on three pieces isn’t her profile.' },
  { id: 'dac_tale_breacher', pilotId: 'warrior', symbol: '⬆️', authorRu: 'Проломщик', authorEn: 'Breacher', nameRu: 'Строго снизу вверх', nameEn: 'Strictly Bottom to Top', textRu: 'Проломщик ставит шампуры вертикально и только вверх: мясо — куда дотянутся угли. Ухватиться есть за что — проверено снизу. Осталось не уронить эту вертикаль на автора. Шашлык выходит высоким, дымным и очень уверенным в себе.', textEn: 'Breacher stands the skewers vertical and only upward: meat wherever the coals reach. There’s something to grab onto — tested from below. Now just don’t drop this vertical onto the author. The shashlik comes out tall, smoky and very confident.' },
  { id: 'dac_tale_interceptor', pilotId: 'assassin', symbol: '💨', authorRu: 'Перехватчик', authorEn: 'Interceptor', nameRu: 'Собрано на скорости', nameEn: 'Assembled at Speed', textRu: 'Долго возитесь, пока маринад «настоится»? Перехватчик успевает дважды: мясо на шампурах, угли с воздухом, гости с аплодисментами — всё на скорости. Минимум лишнего, максимум темпа, и дымок уже тянется следом за цепочкой.', textEn: 'Taking long for the marinade to “settle”? Interceptor makes it twice: meat on skewers, coals fanned, guests applauding — everything at speed. Minimum fuss, maximum tempo, and the smokelet already trails behind the chain.' },
]);
export const DACHA_TALE_IDS = Object.freeze(DACHA_TALES.map(entry => entry.id));
const DACHA_TALE_SET = new Set(DACHA_TALE_IDS);

// Finger trails: two by main-catalog items, one by secondary finds.
export const DACHA_TRAILS = Object.freeze([
  { id: 'dac_trail_smoke', symbol: '💨', metric: 'items', threshold: 5, nameRu: 'Дымок', nameEn: 'Smokelet' },
  { id: 'dac_trail_hangar', symbol: '🏡', metric: 'items', threshold: 15, nameRu: 'Дача в ангаре', nameEn: 'Hangar Dacha' },
  { id: 'dac_trail_sun', symbol: '☀️', metric: 'secondary', threshold: 5, nameRu: 'У искусственного солнца', nameEn: 'By the Artificial Sun' },
]);

export function dachaItemIds() { return new Set(DACHA_ITEM_SET); }

export function dachaTrailsUnlocked(itemIds = [], secondaryCount = 0) {
  const found = new Set(itemIds || []);
  const items = DACHA_ITEM_IDS.filter(id => found.has(id)).length;
  const secondary = Math.max(0, Math.trunc(Number(secondaryCount) || 0));
  return DACHA_TRAILS.filter(trail => (trail.metric === 'items' ? items : secondary) >= trail.threshold);
}

// --- The artificial sun -----------------------------------------------------
// Ignition follows the tree garlands: battle statistics only. Thresholds
// mirror the six garland zones (owner decision 2026-12-23, plan §5):
// spark at maxChain>=6; steps at maxChain>=8, chains5Plus>=10,
// tilesCleared>=120, maxChain>=10; full sun at maxChain>=12 OR
// specialsKilled>=8. Inside a threshold the sun burns proportionally
// (garland litBulbs formula: cur>0 lights a share of cur/target).
export const DACHA_SUN_STEPS = Object.freeze([
  { id: 'spark', stat: 'maxChain', target: 6 },
  { id: 'step_chain8', stat: 'maxChain', target: 8 },
  { id: 'step_chains5', stat: 'chains5Plus', target: 10 },
  { id: 'step_tiles', stat: 'tilesCleared', target: 120 },
  { id: 'step_chain10', stat: 'maxChain', target: 10 },
  { id: 'full', stat: 'full', target: 1 },
]);

export function normalizeDachaStats(raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const num = value => Math.max(0, Math.floor(Number(value) || 0));
  return {
    maxChain: num(src.maxChain),
    chains5Plus: num(src.chains5Plus),
    tilesCleared: num(src.tilesCleared),
    specialsKilled: num(src.specialsKilled),
  };
}

export function dachaSunState(rawStats) {
  const stats = normalizeDachaStats(rawStats);
  const steps = DACHA_SUN_STEPS.map(step => {
    if (step.stat === 'full') {
      const lit = stats.maxChain >= 12 || stats.specialsKilled >= 8;
      const progress = Math.max(stats.maxChain / 12, stats.specialsKilled / 8);
      return { ...step, lit, progress: Math.min(1, progress) };
    }
    const cur = stats[step.stat] || 0;
    return { ...step, lit: cur >= step.target, progress: Math.min(1, cur / step.target) };
  });
  let units = 0;
  for (const step of steps) {
    if (step.lit) units += 1;
    else { units += step.progress; break; }
  }
  const full = steps[steps.length - 1].lit;
  if (full) units = steps.length;
  return {
    stats,
    steps,
    litSteps: steps.filter(step => step.lit).length,
    spark: steps[0].lit,
    full,
    brightness: Math.min(1, units / steps.length),
  };
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validYear(year) {
  return Number.isInteger(year) && year >= 1000 && year <= 9999;
}

// Dates are UTC and windows are half-open. Annual cycles: the dacha window
// (download Apr 24 .. end Jul 1) lives inside one UTC year, so the current
// cycle is the current UTC year in ANY year — the event launches by season
// forever, no code change per year.
export function dachaCycleYearAt(nowMs = raidNowMs()) {
  return new Date(nowMs).getUTCFullYear();
}

export function dachaDates(year) {
  if (!validYear(year)) throw new RangeError('Invalid dacha event year');
  return {
    year,
    downloadAt: Date.UTC(year, 3, 24), // lazy preload: one week before eventAt
    eventAt: Date.UTC(year, 4, 1),
    voluntaryCompletionAt: Date.UTC(year, 5, 10),
    eventEndsAt: Date.UTC(year, 6, 1),
  };
}

export function dachaCalendar(year, nowMs) {
  if (!Number.isFinite(nowMs)) throw new RangeError('Invalid current time');
  const dates = dachaDates(year);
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
    ignorePendingLoot: nowMs >= dates.eventEndsAt,
  };
}

export function readDachaProgress(storage) {
  if (!storage || typeof storage.getItem !== 'function') return { ok: false, reason: 'storage_unavailable' };
  let raw;
  try { raw = storage.getItem(DACHA_PROGRESS_KEY); }
  catch (ignored) { return { ok: false, reason: 'storage_unavailable' }; }
  if (raw === null || raw === undefined) return { ok: true, data: { version: PROGRESS_VERSION, years: {} } };
  let data;
  try { data = JSON.parse(raw); }
  catch (ignored) { return { ok: false, reason: 'invalid_progress' }; }
  if (!isRecord(data) || data.version !== PROGRESS_VERSION || !isRecord(data.years)) {
    return { ok: false, reason: 'invalid_progress' };
  }
  return { ok: true, data };
}

function writeDachaProgress(storage, data) {
  if (!storage || typeof storage.setItem !== 'function') return { ok: false, reason: 'storage_unavailable' };
  try { storage.setItem(DACHA_PROGRESS_KEY, JSON.stringify(data)); }
  catch (ignored) { return { ok: false, reason: 'storage_unavailable' }; }
  return { ok: true };
}

function idList(bucket, field, validSet, catalogOrder) {
  const raw = bucket && Array.isArray(bucket[field]) ? bucket[field] : [];
  if (raw.some(id => typeof id !== 'string')) return null;
  const found = new Set(raw.filter(id => validSet.has(id)));
  return catalogOrder.filter(id => found.has(id));
}

function collectionSnapshot(data, year) {
  const key = String(year);
  const bucket = Object.hasOwn(data.years, key) ? data.years[key] : null;
  if (bucket !== null && !isRecord(bucket)) return null;
  const itemIds = idList(bucket, 'collected', DACHA_ITEM_SET, DACHA_ITEM_IDS);
  const recipeIds = idList(bucket, 'recipes', DACHA_RECIPE_SET, DACHA_RECIPE_IDS);
  const taleIds = idList(bucket, 'tales', DACHA_TALE_SET, DACHA_TALE_IDS);
  if (!itemIds || !recipeIds || !taleIds) return null;
  return {
    bucket,
    itemIds,
    count: itemIds.length,
    complete: itemIds.length === DACHA_ITEM_COUNT,
    recipeIds,
    taleIds,
    secondaryCount: recipeIds.length + taleIds.length,
    stats: normalizeDachaStats(bucket && bucket.stats),
  };
}

export function readDachaCollection(storage, { year = dachaCycleYearAt() } = {}) {
  if (!validYear(year)) return { ok: false, reason: 'invalid_year' };
  const progress = readDachaProgress(storage);
  if (!progress.ok) return progress;
  const snapshot = collectionSnapshot(progress.data, year);
  if (!snapshot) return { ok: false, reason: 'invalid_progress' };
  return {
    ok: true,
    count: snapshot.count,
    complete: snapshot.complete,
    collectedIds: snapshot.itemIds,
    recipeIds: snapshot.recipeIds,
    taleIds: snapshot.taleIds,
    secondaryCount: snapshot.secondaryCount,
    stats: snapshot.stats,
    sun: dachaSunState(snapshot.stats),
  };
}

// The mangal is the guaranteed first artifact (not part of the catalog):
// recording it moves the story stage out of `none`.
export function recordDachaArtifact(storage, { year = dachaCycleYearAt(), nowMs = raidNowMs() } = {}) {
  if (!validYear(year)) return { ok: false, reason: 'invalid_year' };
  if (!Number.isFinite(nowMs)) return { ok: false, reason: 'invalid_time' };
  const progress = readDachaProgress(storage);
  if (!progress.ok) return progress;
  const snapshot = collectionSnapshot(progress.data, year);
  if (!snapshot) return { ok: false, reason: 'invalid_progress' };
  const bucket = snapshot.bucket || {};
  if (bucket.stage === 'artifact_found' || bucket.stage === 'active') {
    return { ok: true, added: false, stage: bucket.stage };
  }
  const next = { ...bucket, stage: 'artifact_found', artifactAt: nowMs };
  delete next.startedAt;
  progress.data.years[String(year)] = next;
  const written = writeDachaProgress(storage, progress.data);
  if (!written.ok) return written;
  return { ok: true, added: true, stage: 'artifact_found' };
}

export function completeDachaIntroduction(storage, { year = dachaCycleYearAt(), nowMs = raidNowMs() } = {}) {
  if (!validYear(year)) return { ok: false, reason: 'invalid_year' };
  if (!Number.isFinite(nowMs)) return { ok: false, reason: 'invalid_time' };
  const progress = readDachaProgress(storage);
  if (!progress.ok) return progress;
  const snapshot = collectionSnapshot(progress.data, year);
  if (!snapshot) return { ok: false, reason: 'invalid_progress' };
  const bucket = snapshot.bucket || {};
  if (bucket.stage === 'active') return { ok: true, alreadyActive: true };
  if (bucket.stage !== 'artifact_found') return { ok: false, reason: 'no_artifact' };
  progress.data.years[String(year)] = { ...bucket, stage: 'active', startedAt: nowMs };
  const written = writeDachaProgress(storage, progress.data);
  if (!written.ok) return written;
  return { ok: true, alreadyActive: false };
}

// Records a catalog item only AFTER the game confirms its board cell was
// picked up. Duplicates never double-count.
export function recordDachaItem(storage, { year = dachaCycleYearAt(), itemId } = {}) {
  if (!validYear(year)) return { ok: false, reason: 'invalid_year' };
  if (typeof itemId !== 'string' || !DACHA_ITEM_SET.has(itemId)) return { ok: false, reason: 'unknown_item' };
  const progress = readDachaProgress(storage);
  if (!progress.ok) return progress;
  const snapshot = collectionSnapshot(progress.data, year);
  if (!snapshot) return { ok: false, reason: 'invalid_progress' };
  if (snapshot.itemIds.includes(itemId)) {
    return { ok: true, added: false, count: snapshot.count, complete: snapshot.complete };
  }
  const collected = [...snapshot.itemIds, itemId];
  progress.data.years[String(year)] = { ...snapshot.bucket, collected };
  const written = writeDachaProgress(storage, progress.data);
  if (!written.ok) return written;
  const count = snapshot.count + 1;
  return { ok: true, added: true, count, complete: count === DACHA_ITEM_COUNT };
}

function recordSecondary(storage, year, field, id, validSet, currentIds) {
  if (!validYear(year)) return { ok: false, reason: 'invalid_year' };
  if (typeof id !== 'string' || !validSet.has(id)) return { ok: false, reason: 'unknown_entry' };
  const progress = readDachaProgress(storage);
  if (!progress.ok) return progress;
  const snapshot = collectionSnapshot(progress.data, year);
  if (!snapshot) return { ok: false, reason: 'invalid_progress' };
  // Secondary loot exists only after the full main catalog (owner model):
  // the foundation refuses early records even if a stale cell slips through.
  if (!snapshot.complete) return { ok: false, reason: 'collection_incomplete' };
  const current = field === 'recipes' ? snapshot.recipeIds : snapshot.taleIds;
  if (current.includes(id)) {
    return { ok: true, added: false, count: snapshot.secondaryCount };
  }
  const next = [...current, id];
  progress.data.years[String(year)] = { ...snapshot.bucket, [field]: next };
  const written = writeDachaProgress(storage, progress.data);
  if (!written.ok) return written;
  return { ok: true, added: true, count: snapshot.secondaryCount + 1 };
}

export function recordDachaRecipe(storage, { year = dachaCycleYearAt(), recipeId } = {}) {
  return recordSecondary(storage, year, 'recipes', recipeId, DACHA_RECIPE_SET, null);
}

export function recordDachaTale(storage, { year = dachaCycleYearAt(), taleId } = {}) {
  return recordSecondary(storage, year, 'tales', taleId, DACHA_TALE_SET, null);
}

// Battle statistics feed the artificial sun. Chains accumulate tiles and
// 5+ chains and track the maximum chain; special kills count separately.
export function recordDachaChain(storage, { year = dachaCycleYearAt(), chainLen } = {}) {
  if (!validYear(year)) return { ok: false, reason: 'invalid_year' };
  const len = Math.floor(Number(chainLen) || 0);
  if (len <= 0) return { ok: true, added: false };
  const progress = readDachaProgress(storage);
  if (!progress.ok) return progress;
  const snapshot = collectionSnapshot(progress.data, year);
  if (!snapshot) return { ok: false, reason: 'invalid_progress' };
  const stats = { ...snapshot.stats };
  stats.tilesCleared += len;
  if (len >= 5) stats.chains5Plus += 1;
  if (len > stats.maxChain) stats.maxChain = len;
  progress.data.years[String(year)] = { ...snapshot.bucket, stats };
  const written = writeDachaProgress(storage, progress.data);
  if (!written.ok) return written;
  return { ok: true, added: true, stats };
}

export function recordDachaSpecialKill(storage, { year = dachaCycleYearAt() } = {}) {
  if (!validYear(year)) return { ok: false, reason: 'invalid_year' };
  const progress = readDachaProgress(storage);
  if (!progress.ok) return progress;
  const snapshot = collectionSnapshot(progress.data, year);
  if (!snapshot) return { ok: false, reason: 'invalid_progress' };
  const stats = { ...snapshot.stats, specialsKilled: snapshot.stats.specialsKilled + 1 };
  progress.data.years[String(year)] = { ...snapshot.bucket, stats };
  const written = writeDachaProgress(storage, progress.data);
  if (!written.ok) return written;
  return { ok: true, added: true, stats };
}

// Closing the event early is allowed from the voluntary date, or any time the
// collection is already complete. Records completedAt exactly once.
export function completeDachaEvent(storage, { year = dachaCycleYearAt(), nowMs = raidNowMs() } = {}) {
  if (!validYear(year)) return { ok: false, reason: 'invalid_year' };
  if (!Number.isFinite(nowMs)) return { ok: false, reason: 'invalid_time' };
  const progress = readDachaProgress(storage);
  if (!progress.ok) return progress;
  const snapshot = collectionSnapshot(progress.data, year);
  if (!snapshot) return { ok: false, reason: 'invalid_progress' };
  const existing = snapshot.bucket && Object.hasOwn(snapshot.bucket, 'completedAt') ? snapshot.bucket.completedAt : null;
  if (existing !== null && existing !== undefined) return { ok: true, alreadyCompleted: true, completedAt: existing };
  if (!snapshot.complete && !dachaCalendar(year, nowMs).canVoluntarilyComplete) {
    return { ok: false, reason: 'too_early' };
  }
  progress.data.years[String(year)] = { ...snapshot.bucket, completedAt: nowMs };
  const written = writeDachaProgress(storage, progress.data);
  if (!written.ok) return written;
  return { ok: true, alreadyCompleted: false, completedAt: nowMs };
}

// --- Debug seeding (the debug gate itself lives in dev_clock.js) ---

export function readDevDachaProgress(storage) {
  const result = readDachaCollection(storage, { year: dachaCycleYearAt() });
  if (!result.ok) return { items: 0, recipes: 0, tales: 0 };
  return { items: result.count, recipes: result.recipeIds.length, tales: result.taleIds.length };
}

// Seeds catalog prefixes: first `items` catalog items, first `recipes`
// recipes and first `tales` tales (secondary only counts with a full main
// catalog — the runtime wrapper refuses partial combinations).
export function applyDevDachaProgress(storage, { items = 0, recipes = 0, tales = 0 } = {}) {
  if (!isDevToolsEnabled()) return { ok: false, reason: 'dev_disabled' };
  if (!storage || typeof storage.setItem !== 'function') return { ok: false, reason: 'storage_unavailable' };
  const clamp = (value, max) => Math.max(0, Math.min(max, Math.trunc(Number(value) || 0)));
  const wantItems = clamp(items, DACHA_ITEM_COUNT);
  const wantRecipes = wantItems === DACHA_ITEM_COUNT ? clamp(recipes, DACHA_RECIPES.length) : 0;
  const wantTales = wantItems === DACHA_ITEM_COUNT ? clamp(tales, DACHA_TALES.length) : 0;
  const progress = readDachaProgress(storage);
  if (!progress.ok) return progress;
  const key = String(dachaCycleYearAt());
  const bucket = { ...(isRecord(progress.data.years[key]) ? progress.data.years[key] : {}) };
  bucket.collected = DACHA_ITEM_IDS.slice(0, wantItems);
  bucket.recipes = DACHA_RECIPE_IDS.slice(0, wantRecipes);
  bucket.tales = DACHA_TALE_IDS.slice(0, wantTales);
  delete bucket.completedAt;
  progress.data.years[key] = bucket;
  const written = writeDachaProgress(storage, progress.data);
  if (!written.ok) return written;
  return { ok: true, items: wantItems, recipes: wantRecipes, tales: wantTales };
}
