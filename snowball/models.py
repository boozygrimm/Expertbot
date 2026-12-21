"""«Снежки» — модели данных, конфиг и стартовый реестр смешных эффектов.

Чистые данные без aiogram, motor и обращений к времени.
Правила: docs/SNOWBALL_GAME_PROTOCOL.md (§4, §8, §13).

Все временные отметки — секунды эпохи UTC (float). Время в ядро передаётся
явно параметром `now` (см. core.py); глобальных `datetime.now()` в пакете нет.
"""
from __future__ import annotations

from .languages import STORED_UI_LANGUAGES

from dataclasses import dataclass, field, fields
from enum import Enum
from typing import Any, Iterable, Mapping, Sequence

PLAYER_RANK = 'player'

#: Семь веток улучшений крепости (дизайн v3, утверждено владельцем 2026-12-16).
#: «Будка охраны» отменена: вместо неё «Стены» (защита от чужих снежков).
UPGRADE_BRANCHES: tuple[str, ...] = (
    'warehouse',   # склад: +мест на складе
    'workshop',    # мастерская: +% к производству снежков
    'range',       # тир: +п.п. к шансу «Замёрз»
    'polygon',     # полигон: новые смешные эффекты
    'press',       # пресс: +с к длительности заморозки
    'heater',      # обогрев: −с от входящей заморозки
    'walls',       # стены: −п.п. к шансу «Замёрз» по вам
)

#: Лестница подуровней (уровни I–V): 3/4/5/6/7 подуровней = 25 шагов.
UPGRADE_LEVEL_SHAPE: tuple[int, ...] = (3, 4, 5, 6, 7)
#: Номер последнего подуровня уровня (шаг, который строит скачок уровня):
#: 3 — конец I, 7 — II, 12 — III, 18 — IV, 25 — V (весь путь ветки).
UPGRADE_LEVEL_ENDS: tuple[int, ...] = (3, 7, 12, 18, 25)
UPGRADE_STEPS: int = sum(UPGRADE_LEVEL_SHAPE)  # 25 подуровней в ветке

#: Прирост эффекта за каждый подуровень (утверждено 2026-12-16, дизайн v3).
#: Приросты убывают по ходу ветки: сильные вначале, к концу — единицы.
UPGRADE_STEP_GAINS: dict[str, tuple[float, ...]] = {
    # Склад: +мест (база 5 → 16/24/29/35/42)
    'warehouse': (4, 4, 3, 3, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1,
                  1, 1, 1, 1, 1, 1, 1),
    # Мастерская: +% к производству (база 100% → 290/385/428/450/464%)
    'workshop': (80, 60, 50, 35, 25, 20, 15, 12, 10, 8, 7, 6,
                 5, 4, 4, 3, 3, 3, 2, 2, 2, 2, 2, 2, 2),
    # Тир: +п.п. к шансу «Замёрз» (база 65% → 75/80,5/83,5/86,5/90%)
    'range': (4, 3, 3, 2, 1.5, 1, 1, 1, 0.5, 0.5, 0.5, 0.5,
              0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5),
    # Полигон: +новых эффектов в реестре (0 → 3/7/12/18/25 эффектов)
    'polygon': (1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1,
                1, 1, 1, 1, 1, 1, 1),
    # Пресс: +с к заморозке (база 30 с → 119/192/231/250/260 с)
    'press': (30, 30, 29, 24, 20, 16, 13, 11, 9, 8, 6, 5,
              4, 4, 3, 3, 3, 2, 2, 2, 2, 1, 1, 1, 1),
    # Обогрев: −с от входящей заморозки (0 → 48/84/102/111/118 с)
    'heater': (18, 16, 14, 12, 10, 8, 6, 5, 4, 4, 3, 2,
               2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1),
    # Стены: −п.п. к шансу «Замёрз» по вам (0 → 10/15,5/18,5/21,5/25%)
    'walls': (4, 3, 3, 2, 1.5, 1, 1, 1, 0.5, 0.5, 0.5, 0.5,
              0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5),
}

#: Цена подуровня в Энергии (одна лестница для всех веток; утверждено 2026-12-16).
#: Суммы по уровням: 12/30/67/148/319; вся ветка — 576 ⚡, все семь — 4032 ⚡.
UPGRADE_STEP_PRICES: tuple[int, ...] = (
    3, 4, 5, 6, 7, 8, 9, 10, 12, 13, 15, 17,
    19, 21, 23, 26, 28, 31, 34, 37, 41, 45, 49, 54, 59,
)

#: Сколько строится скачок уровня (часы): конец I/II/III/IV/V (утверждено 2026-12-16).
#: Подуровни внутри уровня вступают в силу мгновенно; строится один заказ за раз.
UPGRADE_BUILD_HOURS: tuple[float, ...] = (2.0, 6.0, 12.0, 24.0, 48.0)

#: Пределы шанса «Замёрз» с учётом Тира атакующего и Стен цели (дизайн v3).
FREEZE_CHANCE_MIN: float = 40.0
FREEZE_CHANCE_MAX: float = 90.0
#: Уворот и контратака — всегда по 5% (дизайн v3).
FIXED_DODGE_CHANCE: float = 5.0
FIXED_COUNTER_CHANCE: float = 5.0
#: Пол заморозки: 30 с + Пресс − Обогрев, но не меньше 10 с.
FREEZE_SECONDS_MIN: float = 10.0


def branch_step_gain(branch: str, steps: int,
                     table: Mapping[str, Sequence[float]] | None = None) -> float:
    """Суммарный прирост ветки за `steps` первых подуровней (0 — база)."""
    gains = (table if table is not None else UPGRADE_STEP_GAINS).get(branch, ())
    count = max(0, min(int(steps), len(gains)))
    return float(sum(gains[:count]))


def branch_step_price(steps: int, prices: Sequence[int] | None = None) -> int | None:
    """Цена покупки следующего подуровня (``steps`` уже куплено); `None` — ветка пройдена."""
    ladder = UPGRADE_STEP_PRICES if prices is None else prices
    index = int(steps)
    if index < 0 or index >= len(ladder):
        return None
    return int(ladder[index])


def level_for_steps(steps: int) -> int:
    """Уровень (0 — не начата, 1–5 — I–V) по числу купленных подуровней."""
    count = max(0, min(int(steps), UPGRADE_STEPS))
    level = 0
    for end in UPGRADE_LEVEL_ENDS:
        if count >= end:
            level += 1
    return level


def build_hours_for_step(step: int, hours: Sequence[float] | None = None) -> float:
    """Длительность стройки скачка после покупки 1-based шага `step` (0 — мгновенно)."""
    step = int(step)
    table = UPGRADE_BUILD_HOURS if hours is None else hours
    if step in UPGRADE_LEVEL_ENDS:
        index = UPGRADE_LEVEL_ENDS.index(step)
        if index < len(table):
            return float(table[index])
    return 0.0


def is_level_end_step(step: int) -> bool:
    return int(step) in UPGRADE_LEVEL_ENDS


def level_bounds(level: int) -> tuple[int, int]:
    """Границы подуровней уровня `level` (1..5) как `(первый_шаг, последний_шаг)`.

    I — 1–3, II — 4–7, III — 8–12, IV — 13–18, V — 19–25.
    """
    if level < 1 or level > len(UPGRADE_LEVEL_SHAPE):
        return (0, 0)
    start = 1 + sum(UPGRADE_LEVEL_SHAPE[:level - 1])
    end = sum(UPGRADE_LEVEL_SHAPE[:level])
    return (start, end)


#: Единицы эффекта ветки: места склада, проценты, п.п., секунды, эффекты.
BRANCH_UNITS: dict[str, str] = {
    'warehouse': 'places',
    'workshop': 'percent',
    'range': 'pp',
    'polygon': 'effects',
    'press': 'seconds',
    'heater': 'seconds',
    'walls': 'pp',
}

#: Названия веток для интерфейса (RU/EN) — сервер отдаёт их в состоянии.
BRANCH_TITLES: dict[str, tuple[str, str]] = {
    'warehouse': ('Склад', 'Warehouse'),
    'workshop': ('Мастерская', 'Workshop'),
    'range': ('Тир', 'Range'),
    'polygon': ('Полигон', 'Polygon'),
    'press': ('Пресс', 'Press'),
    'heater': ('Обогрев', 'Heater'),
    'walls': ('Стены', 'Walls'),
}


def active_branch_steps(profile: 'Profile', branch: str, now: float | None = None) -> int:
    """Подуровни ветки, которые уже действуют.

    Купленный скачок уровня (шаг 3/7/12/18/25) вступает в силу только после
    стройки (`build.ends_at`): пока заказ этого шага идёт, действует на один
    подуровень меньше. Подуровни внутри уровня действуют сразу.
    """
    steps = profile.branch_steps(branch)
    if not build_is_active(profile, branch, now):
        return steps
    return max(0, steps - 1)


def build_is_active(profile: 'Profile', branch: str, now: float | None = None) -> bool:
    """Идёт ли ещё стройка скачка `branch` (заказ ещё не завершён)."""
    build = profile.build
    if not build or build.get('branch') != branch:
        return False
    ends_at = build.get('ends_at')
    if now is not None and isinstance(ends_at, (int, float)) and float(ends_at) <= float(now):
        return False
    return True


def effective_capacity(config: Config, profile: 'Profile', now: float | None = None) -> int:
    """Вместимость склада: база 5 + Склад (до 42 мест)."""
    return int(round(float(config.start_capacity)
                     + branch_step_gain('warehouse',
                                        active_branch_steps(profile, 'warehouse', now),
                                        config.upgrade_gains)))


def effective_production_rate(config: Config, profile: 'Profile',
                              now: float | None = None) -> float:
    """Скорость производства (снежков/с): база 1/ч × (1 + % Мастерской)."""
    bonus = branch_step_gain('workshop', active_branch_steps(profile, 'workshop', now),
                             config.upgrade_gains)
    return float(config.production_rate) * (1.0 + bonus / 100.0)


def effective_freeze_seconds(config: Config, attacker: 'Profile | None',
                             target: 'Profile | None', now: float | None = None) -> float:
    """Длительность заморозки: 30 с + Пресс атакующего − Обогрев цели, мин 10 с."""
    press = branch_step_gain('press', active_branch_steps(attacker, 'press', now)
                             if attacker is not None else 0, config.upgrade_gains)
    heater = branch_step_gain('heater', active_branch_steps(target, 'heater', now)
                              if target is not None else 0, config.upgrade_gains)
    return max(FREEZE_SECONDS_MIN, float(config.base_freeze_seconds) + press - heater)


def freeze_chance_for(config: Config, attacker: 'Profile | None',
                      target: 'Profile | None', now: float | None = None) -> float:
    """Шанс «Замёрз»: 65% + Тир атакующего − Стены цели, в пределах 40–90%."""
    base = float(config.outcome_weights.get(Outcome.FREEZE, 65.0))
    attack = branch_step_gain('range', active_branch_steps(attacker, 'range', now)
                              if attacker is not None else 0, config.upgrade_gains)
    defense = branch_step_gain('walls', active_branch_steps(target, 'walls', now)
                               if target is not None else 0, config.upgrade_gains)
    return max(FREEZE_CHANCE_MIN, min(FREEZE_CHANCE_MAX, base + attack - defense))


def outcome_weights_for(config: Config, attacker: 'Profile | None',
                        target: 'Profile | None',
                        now: float | None = None) -> dict[Outcome, float]:
    """Веса исходов с учётом Тира атакующего и Стен цели (дизайн v3).

    «Замёрз» — `freeze_chance_for`; уворот и контратака — всегда 5%/5%;
    промах — остаток до 100% (90% − шанс «Замёрз»).
    """
    chance = freeze_chance_for(config, attacker, target, now)
    dodge = float(config.outcome_weights.get(Outcome.DODGE, FIXED_DODGE_CHANCE))
    counter = float(config.outcome_weights.get(Outcome.COUNTER, FIXED_COUNTER_CHANCE))
    miss = max(0.0, 100.0 - chance - dodge - counter)
    return {
        Outcome.FREEZE: chance,
        Outcome.MISS: miss,
        Outcome.DODGE: dodge,
        Outcome.COUNTER: counter,
    }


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


class BoycottedPlayer(InvalidCommand):
    """Игрок в бойкоте «Снежков» (решение владельца 2026-12-21): исключён из
    игры админской командой `/бойкот` — не бросает сам и не может стать целью.

    `is_target=True` — снежком метили в него; иначе бросок пытался сделать он
    сам. Текст ошибки в чат строится без упоминания (@), чтобы не тегать
    игрока ещё и отказом.
    """

    def __init__(self, tg_id: int, *, is_target: bool):
        self.tg_id = int(tg_id)
        self.is_target = bool(is_target)
        code = 'boycotted_target' if self.is_target else 'boycotted_caster'
        super().__init__(code, f'игрок {int(tg_id)} в бойкоте')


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


class NotEnoughEnergy(InvalidCommand):
    """Не хватает Энергии на покупку подуровня постройки."""

    def __init__(self, energy: int, price: int):
        self.energy = int(energy)
        self.price = int(price)
        super().__init__('not_enough_energy', f'нужно {price} ⚡, есть {energy}')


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

#: Реестр Полигона (25 эффектов, открываются по одному на каждом подуровне
#: ветки `polygon`; утверждено владельцем 2026-12-16). Пара — (шаг, эффект):
#: шаг 1..25 — какой подуровень Полигона открывает эффект. Веса суммарно 85 к
#: базовым 100: чем больше открыто, тем чаще выпадают новые эффекты (и тем
#: больше эффектов, которые могут дать +1 ⚡ на конкретной цели).
#: Уровни: I — шаги 1–3, II — 4–7, III — 8–12, IV — 13–18, V — 19–25.
POLYGON_EFFECTS: tuple[tuple[int, Effect], ...] = (
    # I (шаги 1–3, вес 14)
    (1, Effect('snot_icicle', 6.0, 'Сопля-сосулька', 'Icicle Snot')),
    (2, Effect('numb_ears', 6.0, 'Замлевшие уши', 'Numb Ears')),
    (3, Effect('snowman', 2.0, 'Снеговик', 'Snowman')),
    # II (шаги 4–7, вес 17)
    (4, Effect('snow_mustache', 5.0, 'Снежные усы', 'Snow Mustache')),
    (5, Effect('icy_hair', 5.0, 'Ледяная причёска', 'Icy Hairdo')),
    (6, Effect('frozen_phone', 5.0, 'Замёрзший телефон', 'Frozen Phone')),
    (7, Effect('penguin_turn', 2.0, 'Пингвин-разворот', 'Penguin U-Turn')),
    # III (шаги 8–12, вес 18)
    (8, Effect('cold_coffee', 4.0, 'Холодный кофе', 'Cold Coffee')),
    (9, Effect('penguin_walk', 4.0, 'Походка пингвина', 'Penguin Walk')),
    (10, Effect('snow_angel', 4.0, 'Снежный ангел', 'Snow Angel')),
    (11, Effect('frosty_breath', 4.0, 'Морозное дыхание', 'Frosty Breath')),
    (12, Effect('polar_bear', 2.0, 'Белый медведь', 'Polar Bear')),
    # IV (шаги 13–18, вес 17)
    (13, Effect('ice_brows', 4.0, 'Ледяные брови', 'Icy Eyebrows')),
    (14, Effect('nose_icicle', 3.0, 'Сосулька-нос', 'Icicle Nose')),
    (15, Effect('snow_beard', 3.0, 'Снежная борода', 'Snow Beard')),
    (16, Effect('icy_sneakers', 3.0, 'Ледяные кроссовки', 'Icy Sneakers')),
    (17, Effect('snowflake_tongue', 3.0, 'Язык на морозе', 'Frozen Tongue')),
    (18, Effect('blizzard_head', 1.0, 'Вьюга в голове', 'Blizzard in the Head')),
    # V (шаги 19–25, вес 19)
    (19, Effect('cold_fingers', 3.0, 'Замёрзшие пальцы', 'Frozen Fingers')),
    (20, Effect('blue_lips', 3.0, 'Синие губы', 'Blue Lips')),
    (21, Effect('brain_freeze', 3.0, 'Мозг замёрз', 'Brain Freeze')),
    (22, Effect('chilly_chair', 3.0, 'Зябкий стул', 'Chilly Chair')),
    (23, Effect('snow_hat', 3.0, 'Снежная шапка', 'Snow Hat')),
    (24, Effect('icy_glasses', 3.0, 'Ледяные очки', 'Icy Glasses')),
    (25, Effect('ice_cream_king', 1.0, 'Айс-крем король', 'Ice Cream King')),
)


@dataclass(frozen=True)
class Config:
    """Параметры ядра: всё нерешённое (Этап F) — явное поле с именем параметра.

    Значения по умолчанию — утверждённые владельцем (2026-12-14 / 2026-12-15 /
    2026-12-16, дизайн прогрессии v3).
    """

    # Склад и производство (утверждено 2026-12-14).
    start_stock: int = 3
    start_capacity: int = 5
    production_rate: float = 1.0 / 3600.0  # снежков в секунду: 1 снежок/час

    # Заморозка (утверждено 2026-12-14): базово 30 с; Пресс/Обогрев — дизайн v3.
    base_freeze_seconds: float = 30.0

    # Ручная лепка (утверждено 2026-12-15 временно, до балансировки).
    manual_craft_seconds: float = 15.0 * 60.0
    manual_craft_warm_seconds: float = 10.0

    # Смешной эффект: 6 часов (утверждено 2026-12-15 временно, до балансировки).
    effect_duration_seconds: float = 6.0 * 3600.0
    #: Сколько эффектов может висеть на жертве одновременно (стак; решение
    #: владельца 2026-12-20). При переполнении вытесняется самый старый.
    effect_stack_limit: int = 3

    # Кулдаун 12 ч на пару «бросающий → цель» (утверждено 2026-12-14).
    cooldown_seconds: float = 12.0 * 3600.0

    # Базовые вероятности исходов (утверждено 2026-12-15): 65/25/5/5.
    outcome_weights: Mapping[Outcome, float] = field(
        default_factory=lambda: dict(BASE_OUTCOME_WEIGHTS))

    # Лимиты команд (утверждено 2026-12-14).
    salvo_max: int = 10
    chat_max: int = 5

    # Опыт за попадание (утверждено 2026-12-15): +10 атакующему, +5 цели.
    # Дневных лимитов нет (решение владельца 2026-12-16).
    xp_attacker: int = 10
    xp_target: int = 5

    # Энергия (утверждено 2026-12-15).
    energy_per_freeze: int = 1
    energy_new_effect_bonus: int = 1

    # Кэш username/display_name — TTL 24 ч (утверждено 2026-12-14).
    name_ttl_seconds: float = 24.0 * 3600.0

    # Один ранг — «игрок», без уровней (утверждено 2026-12-15).
    default_rank: str = PLAYER_RANK

    # Прогрессия (дизайн v3, утверждено 2026-12-16): таблицы шагов/цен/стройки.
    # Поля нужны, чтобы кастомный `Config` в тестах мог включать прокачку явно
    # (`unlimited_energy=True` — купить шаг без Энергии, для тестов ядра).
    upgrade_gains: Mapping[str, tuple[float, ...]] = field(
        default_factory=lambda: dict(UPGRADE_STEP_GAINS))
    upgrade_prices: tuple[int, ...] = UPGRADE_STEP_PRICES
    upgrade_build_hours: tuple[float, ...] = UPGRADE_BUILD_HOURS
    upgrade_unlimited_energy: bool = False

    # Реестр смешных эффектов (стартовый набор — на усмотрение агента).
    effects: tuple[Effect, ...] = DEFAULT_EFFECTS

    def effect_by_id(self, effect_id: str) -> Effect | None:
        """Эффект по id: стартовый реестр и все эффекты Полигона.

        Полигон открывает новые эффекты в `effects_for_polygon_steps`; поиск
        названия по id (журнал, отчёт о броске) должен находить и их — даже
        если Полигон ещё не прокачан, чтобы старые записи читались.
        """
        for effect in self.all_effects():
            if effect.id == effect_id:
                return effect
        return None

    def effect_ids(self) -> tuple[str, ...]:
        return tuple(effect.id for effect in self.effects)

    def all_effects(self) -> tuple[Effect, ...]:
        """Полный реестр: стартовые + все эффекты Полигона (по шагам)."""
        seen = {effect.id for effect in self.effects}
        extra = [effect for _, effect in POLYGON_EFFECTS if effect.id not in seen]
        return tuple(self.effects) + tuple(extra)

    def polygon_effect_at_step(self, step: int) -> Effect | None:
        """Эффект, который открывает подуровень Полигона `step` (1..25)."""
        for index, (_, effect) in enumerate(POLYGON_EFFECTS, start=1):
            if index == int(step):
                return effect
        return None

    def polygon_step_count(self) -> int:
        return len(POLYGON_EFFECTS)

    def effects_for_polygon_steps(self, steps: int) -> tuple[Effect, ...]:
        """Реестр эффектов при `steps` открытых подуровнях Полигона.

        Стартовые эффекты + столько эффектов Полигона, сколько открыто шагов
        (шаг 1 — первый эффект реестра Полигона и т.д.). Не больше 25.
        """
        count = max(0, min(int(steps), len(POLYGON_EFFECTS)))
        opened = [effect for _, effect in POLYGON_EFFECTS[:count]]
        base = [effect for effect in self.effects
                if effect.id not in {e.id for e in opened}]
        return tuple(base) + tuple(opened)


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
    #: Стак смешных эффектов жертвы (решение владельца 2026-12-20): до
    #: `Config.effect_stack_limit` записей `{'id', 'since', 'until'}` в
    #: порядке накопления. Свойство `effect` — последний элемент стака
    #: (совместимость со старым одиночным слотом).
    effects: list[dict[str, Any]] = field(default_factory=list)
    seasonal_xp: int = 0
    energy: int = 0
    upgrades: dict[str, dict[str, Any]] = field(default_factory=dict)
    #: Текущий заказ стройки скачка уровня (дизайн v3): `{'branch': ..., 'step': n,
    #: 'started_at': ts, 'ends_at': ts}`; один заказ за раз. Подуровни внутри
    #: уровня вступают в силу мгновенно, скачок уровня — по истечении `ends_at`
    #: (лениво, без фоновых таймеров).
    build: dict[str, Any] | None = None
    rank: str = PLAYER_RANK
    cooldowns: dict[int, float] = field(default_factory=dict)
    seen_effects: list[str] = field(default_factory=list)
    fortress_visible: bool = True  # MVP-флаг приватности `+креп` / `-креп`
    #: Счётчики достижений сезона (см. `snowball/achievements.py`): броски,
    #: заморозки, увороты, контратаки, лепка, покупки, накопленная Энергия.
    #: Начинаются с нуля с момента выпуска достижений (2026-12-20).
    stats: dict[str, int] = field(default_factory=dict)
    #: Выданные достижения: id → момент выдачи (секунды эпохи UTC).
    achievements: dict[str, float] = field(default_factory=dict)
    #: Кого игрок заморожен хотя бы раз (для «10 разных целей»); дедупликация
    #: и потолок — в `remember_frozen_target`.
    frozen_targets: list[int] = field(default_factory=list)
    created_at: float = 0.0
    updated_at: float = 0.0

    # ---- состояние ------------------------------------------------------

    def is_frozen(self, now: float) -> bool:
        return self.frozen_until is not None and self.frozen_until > now

    @property
    def effect(self) -> dict[str, Any] | None:
        """Самый свежий эффект стака (совместимость со старым слотом `effect`)."""
        if not self.effects:
            return None
        return max(self.effects, key=lambda entry: float(entry.get('since') or 0))

    @effect.setter
    def effect(self, value: dict[str, Any] | None) -> None:
        # Запись в «старый слот» заменяет стак записью из одного эффекта.
        self.effects = [dict(value)] if value else []

    def active_effects(self, now: float) -> list[dict[str, Any]]:
        """Эффекты стака, которые ещё действуют (в порядке накопления)."""
        active: list[dict[str, Any]] = []
        for entry in self.effects:
            until = entry.get('until')
            if isinstance(until, (int, float)) and until > now:
                active.append(entry)
        return active

    def active_effect(self, now: float) -> dict[str, Any] | None:
        """Последний действующий эффект (для отображения одной строки)."""
        active = self.active_effects(now)
        return active[-1] if active else None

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
        document['stats'] = {str(key): int(value)
                             for key, value in (self.stats or {}).items()}
        document['achievements'] = {str(key): float(value)
                                    for key, value in (self.achievements or {}).items()}
        document['frozen_targets'] = [int(value)
                                      for value in (self.frozen_targets or [])]
        document['upgrades'] = {key: dict(value)
                                for key, value in (self.upgrades or {}).items()}
        document['manual_craft'] = (dict(self.manual_craft) if self.manual_craft else None)
        document['effects'] = [dict(entry) for entry in (self.effects or [])]
        # Старый ключ — последний элемент стака (совместимость при откате).
        document['effect'] = dict(self.effect) if self.effect else None
        document['build'] = dict(self.build) if self.build else None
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
        # Стак эффектов: новый ключ `effects`; старые документы с одним
        # `effect` мигрируют в стак из одного элемента при чтении.
        raw_effects = data.get('effects')
        if raw_effects is None:
            legacy = document.get('effect')
            raw_effects = [legacy] if legacy else []
        stack: list[dict[str, Any]] = []
        for entry in raw_effects or []:
            try:
                stack.append({'id': str(entry['id']),
                              'since': float(entry['since']),
                              'until': float(entry['until'])})
            except (KeyError, TypeError, ValueError):
                continue
        data['effects'] = stack
        upgrades: dict[str, dict[str, Any]] = {}
        for key, value in (data.get('upgrades') or {}).items():
            entry = dict(value)
            if 'level' in entry:
                entry['level'] = int(entry['level'])
            if 'energy_spent' in entry:
                entry['energy_spent'] = int(entry['energy_spent'])
            upgrades[key] = entry
        data['upgrades'] = upgrades
        if data.get('build') is not None:
            build = data['build']
            data['build'] = {'branch': str(build['branch']),
                             'step': int(build['step']),
                             'started_at': float(build['started_at']),
                             'ends_at': float(build['ends_at'])}
        data['seen_effects'] = list(data.get('seen_effects') or [])
        stats_raw = data.get('stats') or {}
        data['stats'] = {}
        for key, value in stats_raw.items():
            try:
                data['stats'][str(key)] = max(0, int(value))
            except (TypeError, ValueError):
                continue
        achievements_raw = data.get('achievements') or {}
        data['achievements'] = {}
        for key, value in achievements_raw.items():
            try:
                data['achievements'][str(key)] = float(value)
            except (TypeError, ValueError):
                continue
        frozen_raw = data.get('frozen_targets') or []
        data['frozen_targets'] = []
        for value in frozen_raw:
            try:
                uid = int(value)
            except (TypeError, ValueError):
                continue
            if uid not in data['frozen_targets']:
                data['frozen_targets'].append(uid)
        if 'tg_id' in data:
            data['tg_id'] = int(data['tg_id'])
        if 'season_id' in data:
            data['season_id'] = int(data['season_id'])
        return cls(**data)

    # ---- прогрессия (дизайн v3) -----------------------------------------

    def branch_steps(self, branch: str) -> int:
        """Сколько подуровней ветки уже куплено (0..25)."""
        entry = (self.upgrades or {}).get(branch) or {}
        try:
            return max(0, int(entry.get('level', 0)))
        except (TypeError, ValueError):
            return 0

    def branch_energy_spent(self, branch: str) -> int:
        entry = (self.upgrades or {}).get(branch) or {}
        try:
            return max(0, int(entry.get('energy_spent', 0)))
        except (TypeError, ValueError):
            return 0

    def polygon_steps(self) -> int:
        """Открытые подуровни Полигона (сколько эффектов реестра добавлено)."""
        return self.branch_steps('polygon')

    # ---- счётчики достижений (см. snowball/achievements.py) --------------

    def stat(self, key: str) -> int:
        """Счётчик сезона (0 — не накапливался или профиль до достижений)."""
        try:
            return max(0, int((self.stats or {}).get(key, 0)))
        except (TypeError, ValueError):
            return 0

    def bump_stat(self, key: str, amount: int = 1) -> int:
        """Увеличить счётчик и вернуть новое значение (0 не уменьшает)."""
        if self.stats is None:
            self.stats = {}
        value = max(0, self.stat(key) + int(amount))
        self.stats[str(key)] = value
        return value

    #: Потолок списка замороженных целей: 1000 уникарных id (~8 КБ документа).
    FROZEN_TARGETS_LIMIT = 1000

    def remember_frozen_target(self, tg_id: int) -> None:
        """Запомнить замороженную цель (дедупликация, потолок — без потери свежих)."""
        if self.frozen_targets is None:
            self.frozen_targets = []
        uid = int(tg_id)
        if uid in self.frozen_targets:
            return
        if len(self.frozen_targets) >= self.FROZEN_TARGETS_LIMIT:
            # Потолок: достижение «10 разных» достигается задолго до него;
            # новые цели важнее старых — вытесняем первую запись.
            self.frozen_targets.pop(0)
        self.frozen_targets.append(uid)

    def pending_build(self, now: float) -> dict[str, Any] | None:
        """Заказ стройки, который ещё идёт (`ends_at > now`), иначе `None`."""
        build = self.build
        if not build:
            return None
        ends_at = build.get('ends_at')
        if isinstance(ends_at, (int, float)) and float(ends_at) > float(now):
            return build
        return None


def new_profile(tg_id: int, season_id: int, now: float,
                config: Config = DEFAULT_CONFIG, *, language: str = 'ru',
                username: str | None = None,
                display_name: str | None = None) -> Profile:
    """Свежий профиль сезона: склад 3/5, 1 снежок/час, ноль опыта и Энергии."""
    lang = language if language in STORED_UI_LANGUAGES else 'ru'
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
        seasonal_xp=0,
        energy=0,
        upgrades={},
        build=None,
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
