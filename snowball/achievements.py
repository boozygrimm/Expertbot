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
                'Снежок улетел', 'Snowball away',
                'Первый бросок сезона — назад дороги нет.',
                'First throw of the season. No turning back.'),
    Achievement('throws_10', '❄️', TIER_BRONZE, 'throws', 10,
                'Разминка закончена', 'Warm-up done',
                'Десять бросков: мышцы разогреты, снежки в обиде.',
                'Ten throws in: muscles warm, snowballs offended.'),
    Achievement('throws_50', '🌨', TIER_SILVER, 'throws', 50,
                'Полсотни', 'Half a hundred',
                'Пятьдесят бросков — рука уже целится сама.',
                'Fifty throws and the arm aims by itself now.'),
    Achievement('throws_250', '🎯', TIER_GOLD, 'throws', 250,
                'Снежкомёт', 'Snow cannon',
                'Двести пятьдесят бросков; рука не отвалилась — уже победа.',
                "Two hundred fifty throws. Arm still attached — that's a win."),
    # ---- Лёд ------------------------------------------------------------
    Achievement('first_freeze', '🧊', TIER_BRONZE, 'freezes', 1,
                'Жертва посинела', 'Turned blue',
                'Красиво, морозно и немного жалко жертву.',
                'Pretty, frosty, and a little bit sorry for the target.'),
    Achievement('freezes_25', '🥶', TIER_SILVER, 'freezes', 25,
                'Холодильник', 'The freezer',
                'Двадцать пять заморозок — продрог даже чат.',
                'Twenty-five freezes. Even the chat caught a chill.'),
    Achievement('freezes_100', '❄️', TIER_GOLD, 'freezes', 100,
                'Хладнокровный', 'Ice cold',
                'Сто заморозок; летом про тебя шепчутся у вентилятора.',
                'A hundred freezes. In summer they whisper about you by the fan.'),
    Achievement('many_targets', '👥', TIER_SILVER, STAT_UNIQUE_TARGETS, 10,
                'Знакомый всем', 'Known to all',
                'Заморозил десять разных — врагов как у самой зимы.',
                'Froze ten different players. As many enemies as winter itself.'),
    # ---- Защита ---------------------------------------------------------
    Achievement('dodge_10', '🐇', TIER_BRONZE, 'dodges', 10,
                'Ути-ти', 'Missed me',
                'Увернулся десять раз — снежки в курсе.',
                'Dodged ten snowballs. The snowballs got the memo.'),
    Achievement('counter_10', '🔄', TIER_SILVER, 'counters', 10,
                'Бумеранг', 'Boomerang',
                'Десять контр-снежков: возвращается всё, даже комплименты.',
                'Ten counters. Everything comes back — even compliments.'),
    # ---- Смешные эффекты ------------------------------------------------
    Achievement('seen_base_effects', '🎁', TIER_BRONZE, STAT_SEEN_BASE_EFFECTS,
                GOAL_SEEN_BASE_EFFECTS,
                'Живая энциклопедия', 'Walking encyclopedia',
                'Видел все стартовые эффекты: лысину, лапти и не только.',
                'Saw every starter effect: bald spot, bast shoes, you name it.'),
    Achievement('seen_20_effects', '🎪', TIER_SILVER, STAT_SEEN_EFFECTS, 20,
                'Ходячий цирк', 'Walking circus',
                'Двадцать эффектов — ты ходячая афиша снежного цирка.',
                'Twenty effects. You are the snow circus poster child.'),
    Achievement('seen_all_effects', '🌟', TIER_GOLD, STAT_SEEN_EFFECTS,
                GOAL_SEEN_EFFECTS,
                'Оскар за эффекты', 'Effect Oscar',
                'Все 34 эффекта увидены — ни один не пропал зря.',
                'All 34 effects seen. None of them went to waste.'),
    # ---- Экономика ------------------------------------------------------
    Achievement('first_upgrade', '🔨', TIER_BRONZE, 'upgrades', 1,
                'Первый кирпич', 'First brick',
                'Первый подуровень куплен — крепость кивает одобрительно.',
                'First sublevel bought. The fortress nods approvingly.'),
    Achievement('energy_100', '⚡', TIER_SILVER, 'energy_earned', 100,
                'Батарейка заряжена', 'Fully charged',
                'Сто ⚡ в кармане — крепость может не спать всю ночь.',
                'A hundred ⚡ in the pocket. The fortress can pull an all-nighter.'),
    Achievement('energy_1000', '🔋', TIER_GOLD, 'energy_earned', 1000,
                'Электростанция', 'Power plant',
                'Тысяча ⚡ — это уже не энергия, а огнетушитель.',
                'A thousand ⚡. Not energy anymore — a fire extinguisher.'),
    Achievement('craft_10', '🧤', TIER_BRONZE, 'crafted', 10,
                'Дед не нужен', 'No Santa needed',
                'Слепил десять снежков руками — Дед Мороз может не приезжать.',
                'Rolled ten snowballs by hand. Santa can skip the visit.'),
    # ---- Опыт -----------------------------------------------------------
    Achievement('xp_500', '⭐', TIER_SILVER, STAT_SEASONAL_XP, 500,
                'Стажёр отработал', 'Intern graduated',
                'Пятьсот XP — стажёрский период официально окончен.',
                'Five hundred XP. The internship is officially over.'),
    Achievement('xp_2000', '🏆', TIER_GOLD, STAT_SEASONAL_XP, 2000,
                'Снежный гуру', 'Snow guru',
                'Две тысячи XP — снежки шепчут твоё имя.',
                'Two thousand XP. The snowballs whisper your name.'),
    # ---- Крепость -------------------------------------------------------
    Achievement('branch_max', '🏗', TIER_GOLD, STAT_BRANCH_BEST, GOAL_BRANCH_BEST,
                'Дошёл до конца', 'End of the line',
                'Одна ветка на максимуме — остальные шесть завидуют.',
                'One branch maxed out. The other six are jealous.'),
    Achievement('fortress_master', '👑', TIER_GOLD, STAT_BRANCHES_MAX,
                GOAL_BRANCHES_MAX,
                'Семь из семи', 'Seven out of seven',
                'Все семь веток на максимуме — крепость неубиваема (пока).',
                'All seven branches maxed. The fortress is unkillable (for now).'),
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
