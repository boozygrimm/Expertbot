"""«Снежки» — сезонные достижения: реестр, прогресс и выдача.

Чистая логика без aiogram, motor и обращений к времени: момент выдачи
передаётся параметром `now`. Достижения сезонные (решение владельца
2026-12-20): живут в профиле сезона (`Profile.achievements`) и сбрасываются
1 мая вместе с XP и крепостью.

Счётчики (`Profile.stats`) накапливаются ядром в точках наград: броски —
`spend_stock`, заморозки/энергия — `_freeze_hit`, увороты/контратаки —
`resolve_throw`/`_dodge_redirect`/`_counter_throw`, лепка —
`_apply_manual_craft_inplace`, покупки — `buy_upgrade`. Счётчики начинаются
с нуля с момента выпуска фичи: достижения, считающиеся от `seasonal_xp`,
`seen_effects` и уровней построек, доступны и старым игрокам сразу.

Выдача: `unlock(profile, now)` перед CAS-записью профиля (сервис); новые
id возвращаются в `CommandReport.unlocked` для строки в отчёте о броске.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Iterable

from .models import (
    DEFAULT_EFFECTS,
    POLYGON_EFFECTS,
    UPGRADE_BRANCHES,
    UPGRADE_STEPS,
    Profile,
)

TIER_BRONZE = 'bronze'
TIER_SILVER = 'silver'
TIER_GOLD = 'gold'
TIERS: tuple[str, ...] = (TIER_BRONZE, TIER_SILVER, TIER_GOLD)

#: Статы, которые читаются из `seasonal_xp` и уровней построек, а не из
#: `Profile.stats` (доступны профилям, созданным до выпуска достижений).
STAT_SEASONAL_XP = 'seasonal_xp'
STAT_UNIQUE_TARGETS = 'unique_targets'
STAT_SEEN_BASE_EFFECTS = 'seen_base_effects'
STAT_SEEN_EFFECTS = 'seen_effects'
STAT_BRANCH_BEST = 'branch_best'
STAT_BRANCHES_MAX = 'branches_max'

#: Цели, которые считаются из реестров ядра (не захардкожены в Achievement.goal
#: там, где реестр может меняться): тест защищает от расхождения.
GOAL_SEEN_BASE_EFFECTS = len(DEFAULT_EFFECTS)                      # 9 стартовых
GOAL_SEEN_EFFECTS = len(DEFAULT_EFFECTS) + len(POLYGON_EFFECTS)    # +25 Полигона
GOAL_BRANCH_BEST = UPGRADE_STEPS                                   # 25 шагов ветки
GOAL_BRANCHES_MAX = len(UPGRADE_BRANCHES)                          # 7 веток


@dataclass(frozen=True)
class Achievement:
    """Одно достижение: id, медаль, условие (`stat` ≥ `goal`) и подписи RU/EN."""

    id: str
    icon: str
    tier: str
    stat: str
    goal: int
    title_ru: str
    title_en: str
    desc_ru: str
    desc_en: str

    def title(self, language: str = 'ru') -> str:
        return self.title_en if language == 'en' else self.title_ru

    def description(self, language: str = 'ru') -> str:
        return self.desc_en if language == 'en' else self.desc_ru


#: Реестр сезона (решение владельца 2026-12-20: сезонные, объявление строкой
#: в отчёте о броске). Порядок — порядок показа в боте и Mini App; набор и
#: формулировки — на усмотрение агента, владелец поправит после первого показа.
ACHIEVEMENTS: tuple[Achievement, ...] = (
    # ---- Броски ---------------------------------------------------------
    Achievement('first_throw', '🥌', TIER_BRONZE, 'throws', 1,
                'Сезон открыт', 'Season opener',
                'Первый снежок улетел в чат — зима идёт по графику до 1 мая.',
                'First snowball into the chat. Winter runs on schedule until May.'),
    Achievement('throws_10', '❄️', TIER_BRONZE, 'throws', 10,
                'Снегопад в чате', 'Chat blizzard',
                'Десять бросков — модератор чата уже нервничает.',
                'Ten throws. The chat admin is already getting nervous.'),
    Achievement('throws_50', '🌨', TIER_SILVER, 'throws', 50,
                'Метель', 'Snowstorm',
                'Пятьдесят бросков — журнал крепости не успевает записывать.',
                'Fifty throws. The fortress journal can barely keep up.'),
    Achievement('throws_250', '🎯', TIER_GOLD, 'throws', 250,
                'Снежная буря', 'Whiteout',
                'Двести пятьдесят бросков — синоптики вежливо просят прекратить.',
                'Two hundred fifty throws. The weather service politely asks you to stop.'),
    # ---- Лёд ------------------------------------------------------------
    Achievement('first_freeze', '🧊', TIER_BRONZE, 'freezes', 1,
                'Тридцать секунд', 'Thirty seconds',
                'Первая заморозка — жертва простояла подо льдом ровно по правилам.',
                'First freeze. The target stood on ice exactly as the rules demand.'),
    Achievement('freezes_25', '🥶', TIER_SILVER, 'freezes', 25,
                'Обогрев бессилен', 'Heater helpless',
                'Двадцать пять заморозок — даже Обогрев в крепости смотрит в сторону.',
                'Twenty-five freezes. Even the fortress Heater looks the other way.'),
    Achievement('freezes_100', '❄️', TIER_GOLD, 'freezes', 100,
                'Синий чат', 'Blue chat',
                'Сто заморозок — половина чата ходит с «Синими губами».',
                'A hundred freezes. Half the chat walks around with Blue Lips.'),
    Achievement('many_targets', '👥', TIER_SILVER, STAT_UNIQUE_TARGETS, 10,
                'Очередь в морозилку', 'Freezer queue',
                'Заморозил десять разных — очередь, как в столовой.',
                'Froze ten different players. The line looks like a cafeteria.'),
    # ---- Защита ---------------------------------------------------------
    Achievement('dodge_10', '🐇', TIER_BRONZE, 'dodges', 10,
                'Не-а', 'Not me',
                'Увернулся десять раз — каждый раз доставалось случайному из чата.',
                'Dodged ten times — a random chat member ate it each time.'),
    Achievement('counter_10', '🔄', TIER_SILVER, 'counters', 10,
                'Обратный адрес', 'Return to sender',
                'Десять контр-снежков: отправил и тут же получил обратно.',
                'Ten counters: sent and received in the very same breath.'),
    # ---- Смешные эффекты ------------------------------------------------
    Achievement('seen_base_effects', '🎁', TIER_BRONZE, STAT_SEEN_BASE_EFFECTS,
                GOAL_SEEN_BASE_EFFECTS,
                'Чих и дрожь', 'Sneeze and shiver',
                'Все стартовые эффекты: Чихает, Дрожь, Изморозь — базовый ужас.',
                'Every starter effect: Sneezing, Shivering, Frostbite — the starter kit.'),
    Achievement('seen_20_effects', '🎪', TIER_SILVER, STAT_SEEN_EFFECTS, 20,
                'Гардероб мороза', 'Frost wardrobe',
                'Двадцать эффектов — Снежные усы, Ледяные брови, Пингвин-разворот.',
                'Twenty effects — Snow Mustache, Icy Eyebrows, Penguin U-Turn.'),
    Achievement('seen_all_effects', '🌟', TIER_GOLD, STAT_SEEN_EFFECTS,
                GOAL_SEEN_EFFECTS,
                'Вьюга в голове', 'Blizzard in the head',
                'Все 34 эффекта — от Сопли-сосульки до Вьюги в голове.',
                'All 34 effects, from Icicle Snot to Blizzard in the Head.'),
    # ---- Комбо стака (решение владельца 2026-12-20) ---------------------
    Achievement('effect_dupe', '🪞', TIER_BRONZE, 'effect_duplicates', 5,
                'Дежавю', 'Déjà vu',
                'Выпал эффект, который уже висит на жертве, — 5 раз.',
                'Rolled effects the target already wears — five times.'),
    Achievement('triple_wrap', '📦', TIER_SILVER, 'stacks_3', 1,
                'Тройная упаковка', 'Triple wrap',
                'Повесь на жертву три эффекта одновременно.',
                'Wrap one target in three effects at once.'),
    Achievement('stack_master', '🧱', TIER_GOLD, 'stacks_3', 20,
                'Мастер упаковки', 'Wrap master',
                'Собери тройную упаковку 20 раз.',
                'Build the triple wrap twenty times.'),
    # ---- Экономика ------------------------------------------------------
    Achievement('first_upgrade', '🔨', TIER_BRONZE, 'upgrades', 1,
                'Робот доволен', 'Robot approves',
                'Первый подуровень — робот-строитель одобрительно щёлкает ключом.',
                'First sublevel. The builder robot clicks its wrench approvingly.'),
    Achievement('energy_100', '⚡', TIER_SILVER, 'energy_earned', 100,
                'Зарядка есть', 'Charged up',
                'Сто ⚡ — робот-строитель уже поглядывает на твой кошелёк.',
                'A hundred ⚡. The builder robot already eyes your wallet.'),
    Achievement('energy_1000', '🔋', TIER_GOLD, 'energy_earned', 1000,
                'Зимний запас', 'Winter reserve',
                'Тысяча ⚡ — хватит на всю зиму до закрытия сезона 1 мая.',
                'A thousand ⚡ — enough to last until the season closes in May.'),
    Achievement('craft_10', '🧤', TIER_BRONZE, 'crafted', 10,
                'Пятнадцать минут', 'Fifteen minutes',
                'Десять снежков руками — по инструкции, 15 минут на каждый.',
                'Ten snowballs by hand — fifteen minutes each, per the manual.'),
    # ---- Опыт -----------------------------------------------------------
    Achievement('xp_500', '⭐', TIER_SILVER, STAT_SEASONAL_XP, 500,
                'Один ранг', 'One rank',
                'Пятьсот XP — ранг всего один, а славы хочется больше.',
                'Five hundred XP. Just one rank, and the glory is getting greedy.'),
    Achievement('xp_2000', '🏆', TIER_GOLD, STAT_SEASONAL_XP, 2000,
                'Журнал легенд', 'Journal legend',
                'Две тысячи XP — твои броски пора вешать в журнал под стекло.',
                'Two thousand XP. Your throws deserve a frame in the fortress journal.'),
    # ---- Крепость -------------------------------------------------------
    Achievement('branch_max', '🏗', TIER_GOLD, STAT_BRANCH_BEST, GOAL_BRANCH_BEST,
                'Галочка в тетрадке', 'One tick done',
                'Одна ветка на максимуме — робот доволен, остальные шесть в очередь.',
                'One branch maxed. The robot is pleased; the other six wait in line.'),
    Achievement('fortress_master', '👑', TIER_GOLD, STAT_BRANCHES_MAX,
                GOAL_BRANCHES_MAX,
                'Семь из семи', 'Seven out of seven',
                'Склад, Мастерская, Тир, Полигон, Пресс, Обогрев и Стены — всё на максимуме.',
                'Store, Workshop, Tier, Polygon, Press, Heater and Walls — all maxed.'),
)

ACHIEVEMENT_IDS: tuple[str, ...] = tuple(item.id for item in ACHIEVEMENTS)

_BY_ID: dict[str, Achievement] = {item.id: item for item in ACHIEVEMENTS}


def achievement_by_id(achievement_id: str) -> Achievement | None:
    return _BY_ID.get(str(achievement_id))


def _seen_ids(profile: Profile) -> set[str]:
    return {str(effect_id) for effect_id in (profile.seen_effects or [])}


def achievement_value(profile: Profile, stat: str) -> int:
    """Текущее значение условия достижения (0 — счётчик ещё не накоплен)."""
    if stat == STAT_SEASONAL_XP:
        return max(0, int(profile.seasonal_xp))
    if stat == STAT_UNIQUE_TARGETS:
        return len(profile.frozen_targets or ())
    if stat == STAT_SEEN_BASE_EFFECTS:
        seen = _seen_ids(profile)
        return sum(1 for effect in DEFAULT_EFFECTS if effect.id in seen)
    if stat == STAT_SEEN_EFFECTS:
        seen = _seen_ids(profile)
        known = ({effect.id for effect in DEFAULT_EFFECTS}
                 | {effect.id for _, effect in POLYGON_EFFECTS})
        return sum(1 for effect_id in known if effect_id in seen)
    if stat == STAT_BRANCH_BEST:
        return max((profile.branch_steps(branch) for branch in UPGRADE_BRANCHES),
                   default=0)
    if stat == STAT_BRANCHES_MAX:
        return sum(1 for branch in UPGRADE_BRANCHES
                   if profile.branch_steps(branch) >= UPGRADE_STEPS)
    return max(0, int(profile.stat(stat)))


def progress(profile: Profile, achievement: Achievement) -> tuple[int, int]:
    """Прогресс `(текущее, цель)` с ограничением целью для показа."""
    current = achievement_value(profile, achievement.stat)
    goal = max(1, int(achievement.goal))
    return min(current, goal), goal


def evaluate(profile: Profile) -> list[str]:
    """Id достижений, которые уже заслужены, но ещё не выданы (порядок реестра)."""
    return [item.id for item in ACHIEVEMENTS
            if item.id not in (profile.achievements or {})
            and achievement_value(profile, item.stat) >= item.goal]


def unlock(profile: Profile, now: float) -> list[str]:
    """Выдать все заслуженные достижения; возвращает только новые id.

    Идемпотентно: повторный вызов без прогресса возвращает пустой список.
    """
    gained = evaluate(profile)
    if not gained:
        return []
    unlocked = profile.achievements if profile.achievements is not None else {}
    profile.achievements = unlocked
    for achievement_id in gained:
        unlocked[achievement_id] = float(now)
    return gained


def unlocked_ids(profile: Profile) -> list[str]:
    """Выданные id в порядке реестра (стабильный порядок для diff и рендера)."""
    unlocked = profile.achievements or {}
    return [item.id for item in ACHIEVEMENTS if item.id in unlocked]


def view(profile: Profile, language: str = 'ru') -> list[dict[str, Any]]:
    """Список для API/Mini App: подписи, прогресс и момент выдачи."""
    unlocked = profile.achievements or {}
    lang = 'en' if language == 'en' else 'ru'
    items: list[dict[str, Any]] = []
    for item in ACHIEVEMENTS:
        current, goal = progress(profile, item)
        earned_at = unlocked.get(item.id)
        items.append({
            'id': item.id,
            'icon': item.icon,
            'tier': item.tier,
            'title': item.title(lang),
            'desc': item.description(lang),
            'unlocked': item.id in unlocked,
            'unlocked_at': (float(earned_at) if earned_at is not None else None),
            'current': current,
            'goal': goal,
        })
    return items


def format_unlocked_lines(ids: Iterable[str], language: str = 'ru', *,
                          limit: int = 3) -> str:
    """Строка для отчёта о броске: «иконка Название» через запятую (≤ `limit`)."""
    unique: list[str] = []
    for achievement_id in ids:
        if achievement_id not in unique:
            unique.append(achievement_id)
    shown = unique[:max(0, int(limit))]
    parts = []
    for achievement_id in shown:
        item = achievement_by_id(achievement_id)
        if item is None:
            continue
        parts.append(f'{item.icon} {item.title(language)}')
    text = ', '.join(parts)
    if len(unique) > len(shown) and text:
        text += '…'
    return text


def counts(profile: Profile) -> dict[str, int]:
    """Счётчики для карточки крепости: `unlocked`/`total`."""
    return {'unlocked': len(profile.achievements or {}),
            'total': len(ACHIEVEMENTS)}


def registry_order(ids: Iterable[str]) -> list[str]:
    """Порядок реестра для произвольного набора id (неизвестные — в конце)."""
    wanted = {str(value) for value in ids}
    ordered = [item_id for item_id in ACHIEVEMENT_IDS if item_id in wanted]
    ordered.extend(sorted(wanted - set(ACHIEVEMENT_IDS)))
    return ordered


def validate_registry() -> list[str]:
    """Ошибки реестра (тесты): id уникальны, тиры и цели корректны."""
    errors: list[str] = []
    seen: set[str] = set()
    for item in ACHIEVEMENTS:
        if item.id in seen:
            errors.append(f'duplicate id: {item.id}')
        seen.add(item.id)
        if item.tier not in TIERS:
            errors.append(f'{item.id}: unknown tier {item.tier!r}')
        if int(item.goal) < 1:
            errors.append(f'{item.id}: goal must be >= 1')
        for field_name in ('title_ru', 'title_en', 'desc_ru', 'desc_en', 'icon'):
            if not str(getattr(item, field_name)).strip():
                errors.append(f'{item.id}: empty {field_name}')
    return errors


def summary(profile: Profile, language: str = 'ru') -> dict[str, Any]:
    """Сводка для API: счётчики + полный список прогресса."""
    counts_ = counts(profile)
    return {
        'unlocked_count': counts_['unlocked'],
        'total': counts_['total'],
        'unlocked': unlocked_ids(profile),
        'achievements': view(profile, language),
    }


# Сохранение совместимости: Mapping нужен типизирующему экспорту пакета.
__all__ = [
    'Achievement', 'ACHIEVEMENTS', 'ACHIEVEMENT_IDS', 'TIERS',
    'TIER_BRONZE', 'TIER_SILVER', 'TIER_GOLD',
    'achievement_by_id', 'achievement_value', 'progress', 'evaluate', 'unlock',
    'unlocked_ids', 'view', 'counts', 'summary', 'registry_order',
    'format_unlocked_lines', 'validate_registry',
    'GOAL_SEEN_BASE_EFFECTS', 'GOAL_SEEN_EFFECTS',
    'GOAL_BRANCH_BEST', 'GOAL_BRANCHES_MAX',
]
