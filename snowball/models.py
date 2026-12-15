"""«Снежки» — модели данных, конфиг и стартовый реестр смешных эффектов.

Чистые данные без aiogram, motor и обращений к времени.
Правила: docs/SNOWBALL_GAME_PROTOCOL.md (§4, §8, §13).

Все временные отметки — секунды эпохи UTC (float). Время в ядро передаётся
явно параметром `now` (см. core.py); глобальных `datetime.now()` в пакете нет.
"""
from __future__ import annotations

from dataclasses import dataclass, field, fields
from enum import Enum
from typing import Any, Iterable, Mapping

PLAYER_RANK = 'player'

#: Шесть веток улучшений крепости (протокол §4; стартовая таблица — Этап F).
UPGRADE_BRANCHES: tuple[str, ...] = (
    'warehouse',   # склад
    'workshop',    # мастерская
    'range',       # тир
    'press',       # пресс
    'heater',      # обогрев
    'guardhouse',  # будка охраны
)


class Outcome(str, Enum):
    """Четыре исхода одного снежка (базовые вероятности 65/25/5/5)."""

    FREEZE = 'freeze'    # Замёрз
    MISS = 'miss'        # Промах
    DODGE = 'dodge'      # Уворот
    COUNTER = 'counter'  # Контратака

    def is_hit(self) -> bool:
        """Результативный исход (всё, кроме промаха)."""
        return self is not Outcome.MISS


#: Порядок тяжести (протокол §8): Замёрз > промах > уворот > контратака.
OUTCOME_SEVERITY: dict[Outcome, int] = {
    Outcome.FREEZE: 3,
    Outcome.MISS: 2,
    Outcome.DODGE: 1,
    Outcome.COUNTER: 0,
}

#: Базовые веса исходов (утверждено 2026-12-15): 65 / 25 / 5 / 5.
BASE_OUTCOME_WEIGHTS: dict[Outcome, float] = {
    Outcome.FREEZE: 65.0,
    Outcome.MISS: 25.0,
    Outcome.DODGE: 5.0,
    Outcome.COUNTER: 5.0,
}


class SnowballError(Exception):
    """Базовая ошибка игрового ядра (не зависит от Telegram/HTTP)."""


class SeasonClosed(SnowballError):
    """Сезон не активен (межсезонье 1 мая — 1 октября UTC)."""


class InvalidCommand(SnowballError):
    """Команда отклонена по игровым правилам; `code` — машинная причина."""

    def __init__(self, code: str, message: str = ''):
        self.code = code
        super().__init__(message or code)


class NoTargetsAvailable(InvalidCommand):
    """Нет подходящих целей для выбора."""

    def __init__(self, message: str = ''):
        super().__init__('no_targets', message)


class CooldownActive(InvalidCommand):
    """Цель на 12-часовом кулдауне у бросающего."""

    def __init__(self, remaining: float):
        self.remaining = remaining
        super().__init__('cooldown', f'кулдаун ещё {int(remaining)} с')


class InsufficientStock(InvalidCommand):
    """Не хватает боезапаса (для броска или серии — отмена целиком)."""

    def __init__(self, stock: int, needed: int):
        self.stock = stock
        self.needed = needed
        super().__init__('no_stock', f'нужно {needed}, есть {stock}')


@dataclass(frozen=True)
class Effect:
    """Смешной эффект из реестра: только комическая тема, на игру не влияет."""

    id: str
    weight: float
    title_ru: str
    title_en: str


#: Стартовый реестр смешных эффектов. Решение владельца 2026-12-15: набор и веса —
#: на усмотрение агента; 8–10 эффектов с разными весами, владелец поправит после
#: первого показа. Веса относительные (сумма 100); реестр не зашит в логику —
#: подменяется через `Config(effects=...)`.
DEFAULT_EFFECTS: tuple[Effect, ...] = (
    Effect('sneeze', 20.0, 'Чихает', 'Sneezing'),
    Effect('shiver', 16.0, 'Дрожь', 'Shivering'),
    Effect('frost', 14.0, 'Изморозь', 'Frostbite'),
    Effect('icicles', 12.0, 'Сосульки', 'Icicles'),
    Effect('red_nose', 10.0, 'Красный нос', 'Red Nose'),
    Effect('chattering', 9.0, 'Зуб на зуб не попадает', 'Chattering Teeth'),
    Effect('snow_in_boot', 8.0, 'Снег в ботинке', 'Snow in Boot'),
    Effect('hiccups', 6.0, 'Икота', 'Hiccups'),
    Effect('goosebumps', 5.0, 'Мурашки', 'Goosebumps'),
)


@dataclass(frozen=True)
class Config:
    """Параметры ядра: всё нерешённое (Этап F) — явное поле с именем параметра.

    Значения по умолчанию — утверждённые владельцем (2026-12-14 / 2026-12-15).
    Временные до балансировки помечены в комментариях.
    """

    # Склад и производство (утверждено 2026-12-14).
    start_stock: int = 3
    start_capacity: int = 5
    production_rate: float = 1.0 / 3600.0  # снежков в секунду: 1 снежок/час

    # Заморозка (утверждено 2026-12-14): базово 30 с; рост от прокачки — Этап F.
    base_freeze_seconds: float = 30.0

    # Ручная лепка (утверждено 2026-12-15 временно, до балансировки).
    manual_craft_seconds: float = 15.0 * 60.0
    manual_craft_warm_seconds: float = 10.0

    # Смешной эффект: 6 часов (утверждено 2026-12-15 временно, до балансировки).
    effect_duration_seconds: float = 6.0 * 3600.0

    # Кулдаун 12 ч на пару «бросающий → цель» (утверждено 2026-12-14).
    cooldown_seconds: float = 12.0 * 3600.0

    # Базовые вероятности исходов (утверждено 2026-12-15): 65/25/5/5.
    outcome_weights: Mapping[Outcome, float] = field(
        default_factory=lambda: dict(BASE_OUTCOME_WEIGHTS))

    # Лимиты команд (утверждено 2026-12-14).
    salvo_max: int = 10
    chat_max: int = 5

    # Опыт за попадание (утверждено 2026-12-15): +10 атакующему, +5 цели.
    xp_attacker: int = 10
    xp_target: int = 5

    # Энергия (утверждено 2026-12-15).
    energy_per_freeze: int = 1
    energy_new_effect_bonus: int = 1

    # Кэш username/display_name — TTL 24 ч (утверждено 2026-12-14).
    name_ttl_seconds: float = 24.0 * 3600.0

    # Один ранг — «игрок», без уровней (утверждено 2026-12-15).
    default_rank: str = PLAYER_RANK

    # Реестр смешных эффектов (стартовый набор — на усмотрение агента).
    effects: tuple[Effect, ...] = DEFAULT_EFFECTS

    def effect_by_id(self, effect_id: str) -> Effect | None:
        for effect in self.effects:
            if effect.id == effect_id:
                return effect
        return None

    def effect_ids(self) -> tuple[str, ...]:
        return tuple(effect.id for effect in self.effects)


DEFAULT_CONFIG = Config()


@dataclass
class Profile:
    """Сезонный профиль игрока: один документ `snowball_profiles` на (tg_id, season_id).

    Поля и семантика — протокол §4. `cooldowns` — карта target_tg_id → timestamp
    (в Python-ключи int, в MongoDB хранятся строками).
    """

    tg_id: int
    season_id: int
    language: str = 'ru'
    username: str | None = None
    display_name: str | None = None
    name_updated_at: float | None = None
    stock: int = 3
    capacity: int = 5
    production_rate: float = 1.0 / 3600.0
    last_production_at: float = 0.0
    manual_craft: dict[str, float] | None = None
    frozen_until: float | None = None
    effect: dict[str, Any] | None = None
    seasonal_xp: int = 0
    energy: int = 0
    upgrades: dict[str, dict[str, int]] = field(default_factory=dict)
    rank: str = PLAYER_RANK
    cooldowns: dict[int, float] = field(default_factory=dict)
    seen_effects: list[str] = field(default_factory=list)
    fortress_visible: bool = True  # MVP-флаг приватности `+креп` / `-креп`
    created_at: float = 0.0
    updated_at: float = 0.0

    # ---- состояние ------------------------------------------------------

    def is_frozen(self, now: float) -> bool:
        return self.frozen_until is not None and self.frozen_until > now

    def active_effect(self, now: float) -> dict[str, Any] | None:
        effect = self.effect
        if not effect:
            return None
        until = effect.get('until')
        if isinstance(until, (int, float)) and until <= now:
            return None
        return effect

    def has_manual_craft(self) -> bool:
        return bool(self.manual_craft)

    def copy(self) -> 'Profile':
        return Profile.from_document(self.to_document())

    # ---- сериализация ---------------------------------------------------

    def to_document(self) -> dict[str, Any]:
        """Документ для MongoDB (ключи кулдаунов — строки, без `_id`)."""
        document = {f.name: getattr(self, f.name) for f in fields(self)}
        document['tg_id'] = int(self.tg_id)
        document['season_id'] = int(self.season_id)
        document['cooldowns'] = {str(int(target)): float(ts)
                                 for target, ts in (self.cooldowns or {}).items()}
        document['seen_effects'] = list(self.seen_effects or [])
        document['upgrades'] = {key: dict(value)
                                for key, value in (self.upgrades or {}).items()}
        document['manual_craft'] = (dict(self.manual_craft) if self.manual_craft else None)
        document['effect'] = dict(self.effect) if self.effect else None
        return document

    @classmethod
    def from_document(cls, document: Mapping[str, Any]) -> 'Profile':
        """Обратное преобразование документа MongoDB в `Profile`."""
        known = {f.name for f in fields(cls)}
        data = {key: document[key] for key in known if key in document}
        cooldowns = data.get('cooldowns') or {}
        data['cooldowns'] = {int(target): float(ts)
                             for target, ts in cooldowns.items()}
        if data.get('manual_craft') is not None:
            craft = data['manual_craft']
            data['manual_craft'] = {'started_at': float(craft['started_at']),
                                    'duration_ms': float(craft['duration_ms'])}
        if data.get('effect') is not None:
            effect = data['effect']
            data['effect'] = {'id': str(effect['id']),
                              'since': float(effect['since']),
                              'until': float(effect['until'])}
        data['upgrades'] = {key: dict(value)
                            for key, value in (data.get('upgrades') or {}).items()}
        data['seen_effects'] = list(data.get('seen_effects') or [])
        if 'tg_id' in data:
            data['tg_id'] = int(data['tg_id'])
        if 'season_id' in data:
            data['season_id'] = int(data['season_id'])
        return cls(**data)


def new_profile(tg_id: int, season_id: int, now: float,
                config: Config = DEFAULT_CONFIG, *, language: str = 'ru',
                username: str | None = None,
                display_name: str | None = None) -> Profile:
    """Свежий профиль сезона: склад 3/5, 1 снежок/час, ноль опыта и Энергии."""
    lang = language if language in ('ru', 'en') else 'ru'
    return Profile(
        tg_id=int(tg_id),
        season_id=int(season_id),
        language=lang,
        username=username,
        display_name=display_name,
        name_updated_at=now if (username is not None or display_name is not None) else None,
        stock=config.start_stock,
        capacity=config.start_capacity,
        production_rate=config.production_rate,
        last_production_at=now,
        manual_craft=None,
        frozen_until=None,
        effect=None,
        seasonal_xp=0,
        energy=0,
        upgrades={},
        rank=config.default_rank,
        cooldowns={},
        seen_effects=[],
        fortress_visible=True,
        created_at=now,
        updated_at=now,
    )


# ---------------------------------------------------------------------------
# Фильтр целей «слабее / сильнее / равный» по seasonal XP и выбор целей
# ---------------------------------------------------------------------------

RELATION_LESS = 'less'
RELATION_MORE = 'more'
RELATION_EQUAL = 'equal'
RELATION_TOKENS: dict[str, str] = {
    'меньше': RELATION_LESS, 'less': RELATION_LESS,
    'больше': RELATION_MORE, 'more': RELATION_MORE,
    '=': RELATION_EQUAL, 'equal': RELATION_EQUAL,
}


def relation_from_token(token: str | None) -> str | None:
    """Разобрать `меньше|больше|=` (RU/EN) в код фильтра; `None` — без фильтра."""
    if token is None:
        return None
    normalized = token.strip().lower()
    if not normalized:
        return None
    relation = RELATION_TOKENS.get(normalized)
    if relation is None:
        raise InvalidCommand('bad_relation', f'неизвестный фильтр: {token!r}')
    return relation


def xp_matches_relation(candidate_xp: int, caster_xp: int, relation: str | None) -> bool:
    """Фильтр «слабее/сильнее/равный» по сезонному опыту."""
    if relation is None:
        return True
    if relation == RELATION_LESS:
        return candidate_xp < caster_xp
    if relation == RELATION_MORE:
        return candidate_xp > caster_xp
    if relation == RELATION_EQUAL:
        return candidate_xp == caster_xp
    raise ValueError(f'unknown relation: {relation!r}')


def filter_targets(candidates: Iterable[Profile], caster: Profile,
                   relation: str | None = None, *,
                   exclude_ids: Iterable[int] = (),
                   exclude_frozen_at: float | None = None) -> list[Profile]:
    """Кандидаты для случайных команд: не сам бросающий, не исключённые,
    проходят фильтр по XP; при `exclude_frozen_at` — только размороженные."""
    excluded = set(exclude_ids) | {int(caster.tg_id)}
    result: list[Profile] = []
    for candidate in candidates:
        if int(candidate.tg_id) in excluded:
            continue
        if not xp_matches_relation(int(candidate.seasonal_xp), int(caster.seasonal_xp),
                                   relation):
            continue
        if exclude_frozen_at is not None and candidate.is_frozen(exclude_frozen_at):
            continue
        result.append(candidate)
    return result


def ordered_targets(candidates: Iterable[Profile]) -> list[Profile]:
    """Стабильный порядок по tg_id — чтобы выбор был детерминированным."""
    return sorted(candidates, key=lambda profile: int(profile.tg_id))
