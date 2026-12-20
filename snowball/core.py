"""«Снежки» — чистое игровое ядро (Этап B): без aiogram, motor и Telegram.

Правила — docs/SNOWBALL_GAME_PROTOCOL.md (§3–§9, §13). Время передаётся явно
(`now`, секунды эпохи UTC), случайность — переданным объектом с `.random()` и
`.choice(seq)` (например `random.Random`). Глобальных `datetime.now()` нет.

Термины:
- «сильнее эффект» — новая заморозка длиннее оставшегося времени (протокол §8);
- «новый эффект» — эффект, который сейчас не действует на данной цели.

Где протокол допускает толкование, ядро следует этим решениям (зафиксировано
в тестах `tests/test_snowball_core.py`):

- Кулдаун 12 ч регистрируется только за «Замёрз» прицельного броска (промах,
  уворот и контратака кулдаун не регистрируют — §6 п.7, §8);
  случайные команды («рандом», «в чат N») кулдаун не регистрируют,
  а Энергию начисляют по общим правилам.
- Опыт: «Замёрз» — +10 бросающему, +5 цели; уворот — +10 бросающему, +5
  исходной цели, +5 случайной цели (§8); контр-снежок — как обычный бросок,
  и его награды определяются его собственным исходом (§8, §13 п.24).
- Если цель уже заморожена и новый эффект слабее или равен остатку — не
  меняется ничего: ни таймер, ни смешной эффект, ни награды.
- Случайная цель уворота получает обычный исход по 65/25/5/5: «Замёрз» —
  полная заморозка с эффектом; «промах» — ничего; «контратака» — она бросает
  бесплатный контр-снежок обратно (глубина 1); второй «уворот» цепь не
  продолжает (один обход, третьей цели нет).
- «Контратака» на контр-снежке не создаёт новый снежок («отбит/пусто»,
  глубина контр-цепи = 1); «уворот» на контр-снежке — без третьей цели.
- `seen_effects` сохраняется для совместимости и не определяет награду.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Mapping, Sequence

from .models import (
    DEFAULT_CONFIG,
    UPGRADE_BRANCHES,
    NotEnoughEnergy,
    UPGRADE_LEVEL_ENDS,
    UPGRADE_STEPS,
    CooldownActive,
    Config,
    InsufficientStock,
    InvalidCommand,
    Outcome,
    Profile,
    SeasonClosed,
    active_branch_steps,
    branch_step_price,
    build_hours_for_step,
    effective_capacity,
    effective_freeze_seconds,
    effective_production_rate,
    filter_targets,
    is_level_end_step,
    level_for_steps,
    new_profile,
    ordered_targets,
    outcome_weights_for,
    xp_matches_relation,
)

RandomSource = Any


# ---------------------------------------------------------------------------
# Сезон (§3): 1 октября — 1 мая UTC, окно полуоткрытое
# ---------------------------------------------------------------------------

def season_id_for(now: float) -> int | None:
    """Год открытия сезона для момента `now`, либо `None` в межсезонье.

    Сезон `Y` идёт `[1 окт Y, 1 мая Y+1)` UTC.
    """
    dt = datetime.fromtimestamp(now, tz=timezone.utc)
    if dt.month >= 10:
        return dt.year
    if dt.month < 5:
        return dt.year - 1  # январь–апрель — хвост сезона прошлого года
    return None  # май–сентябрь — межсезонье


def season_bounds(season_id: int) -> tuple[float, float]:
    """Границы окна `[start, end)` сезона в секундах эпохи UTC."""
    start = datetime(season_id, 10, 1, tzinfo=timezone.utc).timestamp()
    end = datetime(season_id + 1, 5, 1, tzinfo=timezone.utc).timestamp()
    return start, end


def next_season_start(now: float) -> float:
    """Момент открытия следующего сезона (1 октября 00:00 UTC) начиная с `now`."""
    dt = datetime.fromtimestamp(now, tz=timezone.utc)
    year = dt.year + 1 if dt.month >= 10 else dt.year
    return datetime(year, 10, 1, tzinfo=timezone.utc).timestamp()


def current_season(now: float) -> int:
    """`:func:`season_id_for`, но с ошибкой :class:`SeasonClosed` в межсезонье."""
    season_id = season_id_for(now)
    if season_id is None:
        raise SeasonClosed('mezhsezon')
    return season_id


def is_season_active(now: float) -> bool:
    return season_id_for(now) is not None


# ---------------------------------------------------------------------------
# Профиль: создание, имя, производство, ручная лепка, истечение эффекта
# ---------------------------------------------------------------------------

def create_profile(tg_id: int, now: float, config: Config = DEFAULT_CONFIG, *,
                   language: str = 'ru', username: str | None = None,
                   display_name: str | None = None) -> Profile:
    """Создаёт профиль текущего сезона (`SeasonClosed` в межсезонье)."""
    season_id = current_season(now)
    return new_profile(tg_id, season_id, now, config, language=language,
                       username=username, display_name=display_name)


def refresh_name(profile: Profile, now: float, *, username: str | None = None,
                 display_name: str | None = None,
                 config: Config = DEFAULT_CONFIG) -> bool:
    """Обновить кэш имени, только если прошло ≥ TTL 24 ч (или кэша не было).

    Протокол §4: username/display_name — кэш, не идентичность; обновляется раз
    в сутки, не при каждом обращении. Возвращает `True`, если имя обновлено.
    """
    last = profile.name_updated_at
    if last is not None and now - float(last) < config.name_ttl_seconds:
        return False
    profile.username = username
    profile.display_name = display_name
    profile.name_updated_at = float(now)
    return True


def _apply_production_inplace(profile: Profile, now: float, config: Config) -> int:
    """Начислить произведённые снежки по elapsed time (изменяет профиль).

    Дробный остаток часа не теряется: `last_production_at` сдвигается вперёд
    ровно на время, за которое снежки начислены (протокол §9.1). Поэтому
    частые обращения (например, каждую минуту) копят производство, а не
    сбрасывают таймер. Если склад упёрся в `capacity` — `last_production_at`
    становится `now`, избыток не накапливается.
    """
    rate = effective_production_rate(config, profile, now)
    last = float(profile.last_production_at or now)
    elapsed = now - last
    # На полном складе время производства не копится, даже если с момента
    # последней проверки прошло меньше периода изготовления одного снежка.
    if elapsed > 0 and int(profile.stock) >= effective_capacity(config, profile, now):
        profile.last_production_at = float(now)
        return 0
    if elapsed <= 0 or rate <= 0:
        return 0
    produced_raw = int(elapsed * rate)
    if produced_raw <= 0:
        return 0
    room = max(0, effective_capacity(config, profile, now) - int(profile.stock))
    credited = min(produced_raw, room)
    profile.stock = int(profile.stock) + credited
    if produced_raw >= room:
        profile.last_production_at = float(now)  # склад полон: избыток теряется
    else:
        profile.last_production_at = last + produced_raw / rate
    return credited


def apply_production(profile: Profile, now: float, config: Config = DEFAULT_CONFIG) -> int:
    """Догон авто-производства; возвращает число новых снежков.

    В межсезонье производство остановлено и catch-up не считается (§9.3).
    """
    if not is_season_active(now):
        profile.last_production_at = float(now)
        return 0
    return _apply_production_inplace(profile, now, config)


def _apply_manual_craft_inplace(profile: Profile, now: float, config: Config) -> bool:
    craft = profile.manual_craft
    if not craft:
        return False
    started_at = float(craft.get('started_at', 0.0))
    duration_ms = float(craft.get('duration_ms', 0.0))
    if now < started_at + duration_ms / 1000.0:
        return False
    # Завершённая лепка: +1 снежок (не выше вместимости), −10 с от заморозки.
    profile.stock = min(effective_capacity(config, profile, now), int(profile.stock) + 1)
    if profile.frozen_until is not None:
        warmed = float(profile.frozen_until) - config.manual_craft_warm_seconds
        profile.frozen_until = warmed if warmed > now else None
    profile.manual_craft = None
    # Счётчик ручных лепок достижений: `manual_craft` уже снят, поэтому
    # повторный warm того же документа не удваивает ни снежок, ни счётчик.
    profile.bump_stat('crafted')
    return True


def start_manual_craft(profile: Profile, now: float,
                       config: Config = DEFAULT_CONFIG) -> Profile:
    """Запуск ручной лепки из Mini App. При полном складе запрещена (§9.2)."""
    if not is_season_active(now):
        raise SeasonClosed('mezhsezon')
    _apply_production_inplace(profile, now, config)
    if profile.manual_craft:
        raise InvalidCommand('manual_craft_active', 'лепка уже идёт')
    if profile.stock >= effective_capacity(config, profile, now):
        raise InvalidCommand('warehouse_full', 'склад полон')
    profile.manual_craft = {'started_at': float(now),
                            'duration_ms': config.manual_craft_seconds * 1000.0}
    return profile


def apply_manual_craft(profile: Profile, now: float, config: Config = DEFAULT_CONFIG) -> bool:
    """Догон ручной лепки. Возвращает `True`, если лепка завершилась."""
    return _apply_manual_craft_inplace(profile, now, config)


def _apply_effect_expiry_inplace(profile: Profile, now: float) -> bool:
    """Снять из стака истёкшие эффекты. `True` — если стак изменился."""
    if not profile.effects:
        return False
    remaining = [entry for entry in profile.effects
                 if not (isinstance(entry.get('until'), (int, float))
                         and float(entry.get('until')) <= now)]
    if len(remaining) == len(profile.effects):
        return False
    profile.effects = remaining
    return True


def apply_effect_expiry(profile: Profile, now: float, config: Config = DEFAULT_CONFIG) -> bool:
    """Снять истёкший смешной эффект. Возвращает `True`, если эффект снят."""
    return _apply_effect_expiry_inplace(profile, now)


def _apply_build_completion_inplace(profile: Profile, now: float) -> bool:
    """Снять завершённый заказ стройки скачка уровня (ленивый таймер).

    Сам скачок вступает в силу сам собой: `active_branch_steps` перестаёт
    вычитать последний шаг, как только `ends_at <= now`. Здесь заказ просто
    закрывается, чтобы игрок мог заказать следующий.
    """
    build = profile.build
    if not build:
        return False
    ends_at = build.get('ends_at')
    if isinstance(ends_at, (int, float)) and float(ends_at) <= float(now):
        profile.build = None
        return True
    return False


def apply_build_completion(profile: Profile, now: float) -> bool:
    return _apply_build_completion_inplace(profile, now)


# ---------------------------------------------------------------------------
# Прокачка: покупка подуровня и стройка скачка уровня (дизайн v3)
# ---------------------------------------------------------------------------

@dataclass
class UpgradePurchase:
    """Итог покупки подуровня постройки (для ответа Mini App и сервиса)."""

    branch: str
    step: int              # 1-based номер купленного подуровня
    level: int             # уровень после покупки (1..5)
    price: int             # списано Энергии
    energy_spent: int      # всего Энергии в ветке
    build: dict[str, Any] | None = None  # заказ стройки скачка уровня, если начат


def buy_upgrade(profile: Profile, branch: str, now: float,
                config: Config = DEFAULT_CONFIG) -> UpgradePurchase:
    """Купить следующий подуровень ветки за Энергию (дизайн v3, 2026-12-16).

    - Энергия списывается сразу; `upgrades[branch] = {level, energy_spent}`;
    - подуровни внутри уровня вступают в силу мгновенно;
    - скачок уровня (шаги 3/7/12/18/25) строит робот: 2/6/12/24/48 ч, один
      заказ за раз (`profile.build`); до конца стройки действует на один
      подуровень меньше (`active_branch_steps`), таймер ленивый;
    - коды ошибок: `bad_branch`, `branch_complete`, `build_in_progress`,
      `not_enough_energy`.
    """
    if not is_season_active(now):
        raise SeasonClosed('mezhsezon')
    if branch not in UPGRADE_BRANCHES:
        raise InvalidCommand('bad_branch', f'неизвестная ветка: {branch!r}')
    _apply_build_completion_inplace(profile, now)
    steps = profile.branch_steps(branch)
    price = branch_step_price(steps, config.upgrade_prices)
    if price is None:
        raise InvalidCommand('branch_complete', 'ветка пройдена до конца')
    step = steps + 1
    is_jump = is_level_end_step(step)
    pending = profile.pending_build(now)
    if pending and (is_jump or pending.get('branch') == branch):
        # Один заказ стройки за раз; ветка, чей скачок ещё строится, ждёт.
        raise InvalidCommand('build_in_progress', 'робот ещё строит')
    if not config.upgrade_unlimited_energy and int(profile.energy) < price:
        raise NotEnoughEnergy(int(profile.energy), price)
    if not config.upgrade_unlimited_energy:
        profile.energy = int(profile.energy) - price
    spent = profile.branch_energy_spent(branch) + price
    profile.upgrades[branch] = {'level': step, 'energy_spent': spent}
    # Счётчик покупок достижений (покупка необратима — счётчик не откатывается).
    profile.bump_stat('upgrades')
    hours = build_hours_for_step(step, config.upgrade_build_hours)
    build = None
    if hours > 0:
        build = {'branch': branch, 'step': step, 'started_at': float(now),
                 'ends_at': float(now) + hours * 3600.0}
        profile.build = dict(build)
    return UpgradePurchase(branch=branch, step=step, level=level_for_steps(step),
                           price=price, energy_spent=spent, build=build)


def warm_profile(profile: Profile, now: float, config: Config = DEFAULT_CONFIG) -> Profile:
    """Догон состояния до `now`: производство, ручная лепка, эффект, стройка.

    Вызывается на чтении/записи профиля вместо фоновых таймеров (§9).
    """
    if not is_season_active(now):
        return profile
    _apply_production_inplace(profile, now, config)
    _apply_manual_craft_inplace(profile, now, config)
    _apply_effect_expiry_inplace(profile, now)
    _apply_build_completion_inplace(profile, now)
    return profile


# ---------------------------------------------------------------------------
# Проверки перед бросанием: заморозка, запас, кулдаун
# ---------------------------------------------------------------------------

def ensure_can_throw(profile: Profile, now: float) -> None:
    """Замороженный игрок не может начинать «обычные броски» (протокол §4, §8)."""
    if profile.is_frozen(now):
        error = InvalidCommand('frozen', 'игрок заморожен')
        error.remaining = max(0.0, float(profile.frozen_until) - now)
        raise error


def check_stock(profile: Profile, needed: int, now: float,
                config: Config = DEFAULT_CONFIG) -> int:
    """Догоняет производство и проверяет боезапас; возвращает актуальный `stock`.

    Для серии и «в чат N» требуется запас на всё запрошенное N — иначе
    `InsufficientStock`, и команда отменяется целиком (протокол §7, §8).
    """
    if needed < 0:
        raise InvalidCommand('bad_count', 'отрицательное количество')
    _apply_production_inplace(profile, now, config)
    if profile.stock < needed:
        raise InsufficientStock(int(profile.stock), int(needed))
    return int(profile.stock)


def spend_stock(profile: Profile, amount: int, now: float,
                config: Config = DEFAULT_CONFIG) -> int:
    """Списать `amount` снежков после проверки; возвращает остаток.

    Вызывается только путями броска, поэтому здесь же растёт счётчик
    бросков достижений (`throws`).
    """
    check_stock(profile, amount, now, config)
    profile.stock = int(profile.stock) - int(amount)
    profile.bump_stat('throws', int(amount))
    return int(profile.stock)


def cooldown_remaining(caster: Profile, target_tg_id: int, now: float,
                       config: Config = DEFAULT_CONFIG) -> float:
    """Сколько ещё действует 12-часовой кулдаун на пару; 0 — кулдауна нет."""
    ts = (caster.cooldowns or {}).get(int(target_tg_id))
    if ts is None:
        return 0.0
    return max(0.0, config.cooldown_seconds - (now - float(ts)))


def ensure_not_on_cooldown(caster: Profile, target_tg_id: int, now: float,
                           config: Config = DEFAULT_CONFIG) -> None:
    remaining = cooldown_remaining(caster, target_tg_id, now, config)
    if remaining > 0:
        raise CooldownActive(remaining)


# ---------------------------------------------------------------------------
# Розыгрыш исходов и эффектов
# ---------------------------------------------------------------------------

def _weighted_pick(items: Sequence[Any], weights: Sequence[float],
                   rng: RandomSource) -> Any:
    total = sum(float(w) for w in weights)
    if total <= 0:
        return items[0]
    roll = rng.random() * total
    acc = 0.0
    for item, weight in zip(items, weights):
        acc += float(weight)
        if roll < acc:
            return item
    return items[-1]


def choose_outcome(rng: RandomSource, config: Config = DEFAULT_CONFIG,
                   weights: Mapping[Outcome, float] | None = None) -> Outcome:
    """Разыграть исход одного снежка (по умолчанию 65/25/5/5)."""
    table = weights if weights is not None else config.outcome_weights
    outcomes = list(Outcome)
    return _weighted_pick(outcomes, [float(table.get(o, 0.0)) for o in outcomes], rng)


def roll_effect_id(rng: RandomSource, config: Config = DEFAULT_CONFIG, *,
                   polygon_steps: int | None = None) -> str | None:
    """Один случайный смешной эффект из реестра (веса разные); пустой реестр → None.

    `polygon_steps` — действующие подуровни Полигона атакующего: реестр
    расширяется открытыми эффектами (дизайн v3). Без него — базовый реестр.
    """
    effects = list(config.effects if polygon_steps is None
                   else config.effects_for_polygon_steps(polygon_steps))
    if not effects:
        return None
    return _weighted_pick([e.id for e in effects], [float(e.weight) for e in effects], rng)


def choose_effect(rng: RandomSource, config: Config = DEFAULT_CONFIG, *,
                  polygon_steps: int | None = None) -> str | None:
    return roll_effect_id(rng, config, polygon_steps=polygon_steps)


def roll_salvo_outcomes(rng: RandomSource, count: int,
                        config: Config = DEFAULT_CONFIG, *,
                        weights: Mapping[Outcome, float] | None = None
                        ) -> list[Outcome]:
    """Исходы серии (§7): разыгрываются, пока не выпадет первый не-«промах».

    Возвращает ровно `count` элементов: разыгранные исходы до первого
    результативного (включительно) и `Outcome.MISS` для остальных снежков,
    которые списываются впустую (их исход не разыгрывался).
    """
    count = max(0, int(count))
    outcomes: list[Outcome] = []
    finished = False
    for _ in range(count):
        if finished:
            outcomes.append(Outcome.MISS)
            continue
        outcome = choose_outcome(rng, config, weights=weights)
        outcomes.append(outcome)
        if outcome is not Outcome.MISS:
            finished = True
    return outcomes


# ---------------------------------------------------------------------------
# Заморозка: таймер и «продление на разницу»
# ---------------------------------------------------------------------------

def freeze_timer_after_freeze(frozen_until: float | None, now: float,
                              freeze_seconds: float) -> float:
    """Новый `frozen_until` после попадания «Замёрз» (протокол §8).

    Если цель не была заморожена — `now + freeze_seconds`.
    Если уже заморожена — таймер не перезапускается: продлевается на разницу
    между новым эффектом и оставшимся временем:
    `new_end = old_end + (new_duration - remaining)` (= `now + new_duration` при
    сильном эффекте). Слабый/равный эффект (новая длительность ≤ остатка)
    ничего не меняет.
    """
    if frozen_until is None or frozen_until <= now:
        return now + freeze_seconds
    remaining = frozen_until - now
    if freeze_seconds <= remaining:
        return frozen_until
    return frozen_until + (freeze_seconds - remaining)


# ---------------------------------------------------------------------------
# Результаты разрешения броска
# ---------------------------------------------------------------------------

@dataclass
class EnergyResult:
    total: int = 0
    reasons: list[str] = field(default_factory=list)


@dataclass
class XpResult:
    """Опыт за бросок: `caster` — бросавший команду, `target` — её цель,
    `others` — прочие получившие (случайная цель уворота и т.п.)."""

    caster: int = 0
    target: int = 0
    others: dict[int, int] = field(default_factory=dict)


@dataclass
class TargetResolved:
    """Итог исхода для одной цели (после розыгрыша исхода)."""

    outcome: Outcome
    applied: bool = True                 # изменилось ли состояние цели
    frozen_until_before: float | None = None
    frozen_until_after: float | None = None
    effect_id: str | None = None
    effect_until: float | None = None
    #: Стак жертвы в момент комбо «вырос до полного» (решение владельца
    #: 2026-12-20): три id подряд — повод для реплики в отчёте. Пусто,
    #: если комбо не случилось.
    combo_effect_ids: tuple[str, ...] = ()
    energy: EnergyResult = field(default_factory=EnergyResult)
    xp: XpResult = field(default_factory=XpResult)


@dataclass
class ThrowResolution:
    """Итог одного броска (или серии/массовой команды как одной команды).

    `xp` — в перспективе команды: `caster` — её инициатор, `target` — её цель.
    `counter`/`counter_outcome` — результат контр-снежка (если он был).
    """

    outcome: Outcome
    target: TargetResolved | None = None
    dodge_target_id: int | None = None
    dodge_target: TargetResolved | None = None
    counter: TargetResolved | None = None
    counter_outcome: Outcome | None = None
    counter_xp: XpResult | None = None
    salvo_outcomes: list[Outcome] = field(default_factory=list)
    energy: EnergyResult = field(default_factory=EnergyResult)
    xp: XpResult = field(default_factory=XpResult)
    cooldown_registered: bool = False


# ---------------------------------------------------------------------------
# Применение исходов
# ---------------------------------------------------------------------------

def _hit_xp(attacker: Profile, target: Profile, config: Config,
            grant_xp: bool) -> XpResult:
    """Опыт за попадание «Замёрз»: +10 бросающему и +5 цели (утверждено 2026-12-15)."""
    xp = XpResult()
    if grant_xp:
        xp.caster = config.xp_attacker
        xp.target = config.xp_target
        attacker.seasonal_xp += xp.caster
        target.seasonal_xp += xp.target
    return xp


def _freeze_hit(attacker: Profile, target: Profile, now: float, rng: RandomSource,
                config: Config, *, grant_energy: bool,
                grant_xp: bool = True) -> TargetResolved:
    """«Замёрз»: таймер (продление на разницу), смешной эффект, Энергия, опыт.

    Слабый/равный эффект по уже замороженной цели (`applied=False`) не меняет
    ничего и не даёт опыта (решение владельца 2026-12-16).
    """
    old_end = target.frozen_until if target.is_frozen(now) else None
    freeze_seconds = effective_freeze_seconds(config, attacker, target, now)
    new_end = freeze_timer_after_freeze(old_end, now, freeze_seconds)
    if old_end is not None and new_end == old_end:
        # Цель уже заморожена, новый эффект слабее или равен текущему: не меняется
        # ничего — ни таймер, ни смешной эффект, ни Энергия, ни опыт (решение
        # владельца 2026-12-16).
        return TargetResolved(outcome=Outcome.FREEZE, applied=False,
                              frozen_until_before=old_end, frozen_until_after=old_end)
    was_frozen = old_end is not None
    target.frozen_until = new_end

    # Счётчики достижений (см. snowball/achievements.py): заморозка засчитана,
    # цель запоминается для «10 разных игроков».
    attacker.bump_stat('freezes')
    attacker.remember_frozen_target(int(target.tg_id))

    # Смешной эффект: стак до `effect_stack_limit` одновременно (решение
    # владельца 2026-12-20); реестр расширен подуровнями Полигона атакующего
    # (дизайн v3). Повтор уже висящего эффекта продлевает его срок и не даёт
    # бонуса за «новый эффект»: дубликат = эффект уже есть в стаке жертвы.
    effect_id = roll_effect_id(rng, config,
                               polygon_steps=active_branch_steps(attacker, 'polygon', now))
    # Истёкшие записи снимаются сразу — в проверке дубликата они не участвуют.
    target.effects = [entry for entry in (target.effects or [])
                      if float(entry.get('until') or 0) > now]
    stack_ids = [str(entry.get('id')) for entry in target.effects]
    effect_is_new = effect_id is not None and effect_id not in stack_ids
    effect_until_value: float | None = None
    combo_ids: tuple[str, ...] = ()
    if effect_id is not None:
        if effect_is_new:
            entry = {'id': effect_id, 'since': float(now),
                     'until': float(now) + config.effect_duration_seconds}
            target.effects.append(entry)
            while len(target.effects) > config.effect_stack_limit:
                target.effects.pop(0)  # вытесняется самый старый эффект
            effect_until_value = float(entry['until'])
        else:
            for entry in target.effects:
                if str(entry.get('id')) == effect_id:
                    entry['until'] = float(now) + config.effect_duration_seconds
                    effect_until_value = float(entry['until'])
                    break
        # Комбо «тройная упаковка»: стак вырос до полного объёма — реплика
        # в отчёте и счётчики достижений (`stacks_3`).
        if (len(target.effects) >= config.effect_stack_limit
                and len(stack_ids) < config.effect_stack_limit):
            combo_ids = tuple(str(entry.get('id')) for entry in target.effects)
            attacker.bump_stat('stacks_3')
        if not effect_is_new:
            attacker.bump_stat('effect_duplicates')
        # Историческое поле остаётся совместимым со старыми профилями.
        if effect_id not in attacker.seen_effects:
            attacker.seen_effects.append(effect_id)

    energy = EnergyResult()
    if grant_energy:
        if not was_frozen:
            energy.total += config.energy_per_freeze
            energy.reasons.append('target_unfrozen_freeze')
        if effect_is_new:
            energy.total += config.energy_new_effect_bonus
            energy.reasons.append('effect_new')
    attacker.energy += energy.total
    if energy.total:
        attacker.bump_stat('energy_earned', int(energy.total))

    xp = _hit_xp(attacker, target, config, grant_xp)

    return TargetResolved(outcome=Outcome.FREEZE, applied=True,
                          frozen_until_before=old_end, frozen_until_after=new_end,
                          effect_id=effect_id,
                          effect_until=effect_until_value,
                          combo_effect_ids=combo_ids,
                          energy=energy, xp=xp)


def _no_effect_result(target: Profile, outcome: Outcome, now: float) -> TargetResolved:
    """Исход, который не меняет состояние цели (промах/уворот/отбит)."""
    frozen = target.frozen_until if target.is_frozen(now) else None
    return TargetResolved(outcome=outcome, applied=False,
                          frozen_until_before=frozen, frozen_until_after=frozen)


def _apply_plain_outcome(attacker: Profile, target: Profile, outcome: Outcome,
                         now: float, rng: RandomSource, config: Config, *,
                         grant_energy: bool, grant_xp: bool = True) -> TargetResolved:
    """FREEZE/MISS без цепей (для случайной цели уворота и контр-снежка)."""
    if outcome is Outcome.FREEZE:
        return _freeze_hit(attacker, target, now, rng, config,
                           grant_energy=grant_energy, grant_xp=grant_xp)
    return _no_effect_result(target, outcome, now)


def _counter_throw(thrower: Profile, victim: Profile, now: float, rng: RandomSource,
                   config: Config, *, grant_energy: bool) -> ThrowResolution:
    """Контр-снежок: бесплатный обычный бросок `thrower → victim` (глубина 1).

    Исходы — те же 4; «контратака» на контр-снежке не создаёт новый снежок
    («отбит/пусто»); «уворот» на контр-снежке — без третьей цели. Запас не
    тратится, кулдаун не регистрируется. Награды — как в обычном броске:
    опыт +10 бросающему контр-снежок и +5 цели; Энергия — только за «Замёрз»
    по правилам «Замёрз». `xp` — в перспективе контр-снежка: `caster` —
    `thrower`, `target` — `victim`.
    """
    resolution = ThrowResolution(outcome=Outcome.COUNTER)
    outcome = choose_outcome(rng, config,
                             weights=outcome_weights_for(config, thrower, victim, now))
    if outcome is Outcome.COUNTER:
        resolution.counter_outcome = Outcome.MISS  # глубина 1: цепь не продолжается
        sub = _no_effect_result(victim, Outcome.MISS, now)
    elif outcome is Outcome.DODGE:
        resolution.counter_outcome = Outcome.DODGE
        sub = _no_effect_result(victim, Outcome.DODGE, now)
        # Уворот от контр-снежка — в счётчик уворотов жертвы (достижения).
        victim.bump_stat('dodges')
        # Без третьей цели уворот даёт только +10 бросавшему и +5 увернувшемуся.
        resolution.xp = XpResult(caster=config.xp_attacker, target=config.xp_target)
        thrower.seasonal_xp += config.xp_attacker
        victim.seasonal_xp += config.xp_target
    else:
        resolution.counter_outcome = outcome
        sub = _apply_plain_outcome(thrower, victim, outcome, now, rng, config,
                                   grant_energy=grant_energy)
        resolution.xp = XpResult(caster=sub.xp.caster, target=sub.xp.target)
    resolution.counter = sub
    resolution.energy = sub.energy
    return resolution


def _dodge_redirect(thrower: Profile, dodger: Profile, now: float, rng: RandomSource,
                    config: Config, *, chat_participants: Sequence[Profile] | None,
                    grant_energy: bool) -> ThrowResolution:
    """«Уворот» (§8): цель увернулась; снежок сносит случайного игрока из беседы.

    Награды: +10 бросающему, +5 исходной цели (увернулась), +5 случайной цели;
    для случайного игрока разыгрывается обычный исход (включая «Замёрз» и
    смешной эффект); Энергия — по правилам «Замёрз» (если случайная цель была
    разморожена). Кулдаун не регистрируется. Один «уворот» — один обход:
    второй «уворот» на случайной цели цепь не продолжает.
    """
    resolution = ThrowResolution(outcome=Outcome.DODGE)
    xp = XpResult(caster=config.xp_attacker, target=config.xp_target)
    thrower.seasonal_xp += xp.caster
    dodger.seasonal_xp += xp.target
    resolution.xp = xp
    # Уворот жертвы — в её счётчик уворотов (достижения).
    dodger.bump_stat('dodges')

    if not chat_participants:
        return resolution  # в личке или в пустой беседе второго попадания нет

    candidates = ordered_targets(filter_targets(chat_participants, thrower,
                                                exclude_ids=(dodger.tg_id,)))
    if not candidates:
        return resolution
    random_target = rng.choice(candidates)
    resolution.dodge_target_id = int(random_target.tg_id)
    sub_outcome = choose_outcome(
        rng, config, weights=outcome_weights_for(config, thrower, random_target, now))
    extra_xp = config.xp_target  # +5 случайной цели — всегда
    if sub_outcome is Outcome.FREEZE:
        sub = _freeze_hit(thrower, random_target, now, rng, config,
                          grant_energy=grant_energy, grant_xp=False)
        resolution.energy = sub.energy
    elif sub_outcome is Outcome.COUNTER:
        # Случайная цель бросает контр-снежок обратно бросавшему (глубина 1).
        sub = _no_effect_result(random_target, Outcome.COUNTER, now)
        # Контр-снежок случайной цели — в её счётчик контратак (достижения).
        random_target.bump_stat('counters')
        counter = _counter_throw(random_target, thrower, now, rng, config,
                                 grant_energy=grant_energy)
        resolution.counter = counter.counter
        resolution.counter_outcome = counter.counter_outcome
        resolution.counter_xp = counter.xp
        resolution.energy = counter.energy
    else:
        if sub_outcome is Outcome.DODGE:
            # Уворот случайной цели — в её счётчик уворотов (достижения).
            random_target.bump_stat('dodges')
        sub = _no_effect_result(random_target, sub_outcome, now)

    random_target.seasonal_xp += extra_xp
    xp.others[int(random_target.tg_id)] = xp.others.get(int(random_target.tg_id), 0) + extra_xp
    resolution.dodge_target = sub
    return resolution


# ---------------------------------------------------------------------------
# Разрешение броска по уже разыгранному исходу
# ---------------------------------------------------------------------------

def resolve_throw(caster: Profile, target: Profile, outcome: Outcome, now: float,
                  rng: RandomSource, config: Config = DEFAULT_CONFIG, *,
                  chat_participants: Sequence[Profile] | None = None,
                  register_cooldown: bool = True,
                  grant_energy: bool = True) -> ThrowResolution:
    """Разрешить бросок по уже разыгранному исходу.

    `register_cooldown=True` — прицельный бросок (кулдаун 12 ч при «Замёрз»);
    `grant_energy=False` отключает награды для специальных сценариев;
    регистрация кулдауна управляется отдельно.
    """
    if not is_season_active(now):
        raise SeasonClosed('mezhsezon')
    if int(caster.tg_id) == int(target.tg_id):
        raise InvalidCommand('self_throw', 'бросок в себя запрещён')

    if outcome is Outcome.MISS:
        return ThrowResolution(outcome=Outcome.MISS)

    if outcome is Outcome.FREEZE:
        target_res = _freeze_hit(caster, target, now, rng, config,
                                 grant_energy=grant_energy)
        resolution = ThrowResolution(outcome=Outcome.FREEZE, target=target_res,
                                     energy=target_res.energy, xp=target_res.xp)
        if register_cooldown and grant_energy:
            caster.cooldowns[int(target.tg_id)] = float(now)
            resolution.cooldown_registered = True
        return resolution

    if outcome is Outcome.DODGE:
        return _dodge_redirect(caster, target, now, rng, config,
                               chat_participants=chat_participants,
                               grant_energy=grant_energy)

    # Контратака: цель бросает бесплатный снежок обратно атакующему.
    # Счётчик контратак цели (достижения): исход исходного броска — «контратака».
    target.bump_stat('counters')
    counter = _counter_throw(target, caster, now, rng, config,
                             grant_energy=grant_energy)
    counter.outcome = Outcome.COUNTER  # исход исходного броска
    # Переводим опыт контр-снежка в перспективу команды: её инициатор — caster.
    counter.xp = XpResult(caster=counter.xp.target, target=counter.xp.caster,
                          others=dict(counter.xp.others))
    return counter


def run_single(caster: Profile, target: Profile, now: float, rng: RandomSource,
               config: Config = DEFAULT_CONFIG, *,
               chat_participants: Sequence[Profile] | None = None,
               register_cooldown: bool = True,
               grant_energy: bool = True) -> ThrowResolution:
    """Одиночный бросок: розыгрыш исхода + применение."""
    if not is_season_active(now):
        raise SeasonClosed('mezhsezon')
    if int(caster.tg_id) == int(target.tg_id):
        raise InvalidCommand('self_throw', 'бросок в себя запрещён')
    outcome = choose_outcome(rng, config,
                             weights=outcome_weights_for(config, caster, target, now))
    return resolve_throw(caster, target, outcome, now, rng, config,
                         chat_participants=chat_participants,
                         register_cooldown=register_cooldown,
                         grant_energy=grant_energy)


def run_salvo(caster: Profile, target: Profile, now: float, rng: RandomSource,
              count: int, config: Config = DEFAULT_CONFIG, *,
              chat_participants: Sequence[Profile] | None = None,
              register_cooldown: bool = True) -> ThrowResolution:
    """Серия до 10 снежков по одной цели (§7).

    Серия заканчивается на первом результативном броске: остальные снежки
    списываются впустую. Расход боезапаса и проверка `stock` — на вызывающей
    стороне (атомарность, §10; см. `check_stock`/`spend_stock`); ядро
    разрешает исходы и начисляет награды.
    """
    if not is_season_active(now):
        raise SeasonClosed('mezhsezon')
    if int(caster.tg_id) == int(target.tg_id):
        raise InvalidCommand('self_throw', 'бросок в себя запрещён')
    if count < 1 or count > config.salvo_max:
        raise InvalidCommand('bad_salvo', f'серия должна быть 1..{int(config.salvo_max)}')

    outcomes = roll_salvo_outcomes(
        rng, count, config, weights=outcome_weights_for(config, caster, target, now))
    final = next((o for o in outcomes if o is not Outcome.MISS), Outcome.MISS)
    if final is Outcome.MISS:
        return ThrowResolution(outcome=Outcome.MISS, salvo_outcomes=list(outcomes))
    resolution = resolve_throw(caster, target, final, now, rng, config,
                               chat_participants=chat_participants,
                               register_cooldown=register_cooldown, grant_energy=True)
    resolution.salvo_outcomes = list(outcomes)
    return resolution


def free_counter_throw(thrower: Profile, victim: Profile, now: float, rng: RandomSource,
                       config: Config = DEFAULT_CONFIG, *, grant_energy: bool = True
                       ) -> ThrowResolution:
    """Свободный контр-снежок `thrower → victim` (без контекста беседы, глубина 1).

    `xp` — в перспективе контр-снежка: `caster` — `thrower`, `target` — `victim`.
    """
    if not is_season_active(now):
        raise SeasonClosed('mezhsezon')
    if int(thrower.tg_id) == int(victim.tg_id):
        raise InvalidCommand('self_throw', 'бросок в себя запрещён')
    return _counter_throw(thrower, victim, now, rng, config, grant_energy=grant_energy)


# ---------------------------------------------------------------------------
# Массовый бросок «в чат N» и случайная цель «рандома» (§8, §13 п.25)
# ---------------------------------------------------------------------------

def select_random_target(caster: Profile, candidates: Sequence[Profile], now: float,
                         rng: RandomSource, *, relation: str | None = None
                         ) -> Profile | None:
    """Глобальный «рандом»: случайная **размороженная** цель из известных игре."""
    pool = ordered_targets(filter_targets(candidates, caster, relation,
                                          exclude_frozen_at=now))
    if not pool:
        return None
    return rng.choice(pool)


def choose_random_target(candidates: Sequence[Profile], caster: Profile, now: float,
                         rng: RandomSource, *, relation: str | None = None
                         ) -> Profile | None:
    return select_random_target(caster, candidates, now, rng, relation=relation)


def _sample_without_replacement(rng: RandomSource, pool: Sequence[Profile],
                                k: int) -> list[Profile]:
    if hasattr(rng, 'sample'):
        return list(rng.sample(list(pool), k))
    remaining = list(pool)
    picked: list[Profile] = []
    for _ in range(k):
        index = int(rng.random() * len(remaining))
        if index >= len(remaining):
            index = len(remaining) - 1
        picked.append(remaining.pop(index))
    return picked


def select_mass_chat_targets(caster: Profile, participants: Sequence[Profile],
                             count: int, now: float, rng: RandomSource,
                             config: Config = DEFAULT_CONFIG, *,
                             relation: str | None = None) -> list[Profile]:
    """Выбрать до `count` целей для `/снежок в чат N` (§8, утверждено 2026-12-15).

    Инициатор не входит; цели в 12-ч кулдауне у бросающего заменяются другими
    подходящими; замороженные допускаются (возможен бонус за новый эффект).
    При нехватке подходящих возвращает меньшее число (сколько доступно).
    """
    if count < 1 or count > config.chat_max:
        raise InvalidCommand('bad_mass_count',
                             f'целей должно быть 1..{int(config.chat_max)}')
    cooldown_ids = {int(tg_id) for tg_id in (caster.cooldowns or {})
                    if cooldown_remaining(caster, tg_id, now, config) > 0}
    pool = ordered_targets(filter_targets(participants, caster, relation,
                                          exclude_ids=cooldown_ids))
    if not pool:
        return []
    k = min(int(count), len(pool))
    return _sample_without_replacement(rng, pool, k)


@dataclass
class MassResolution:
    targets: list[tuple[int, ThrowResolution]] = field(default_factory=list)


def run_mass_chat(caster: Profile, targets: Sequence[Profile], now: float,
                  rng: RandomSource, config: Config = DEFAULT_CONFIG, *,
                  participants: Sequence[Profile] | None = None
                  ) -> MassResolution:
    """Разрешить массовый бросок по выбранным целям — по результату на цель.

    Энергия и опыт начисляются по обычным правилам для каждой цели;
    кулдаун не регистрируется.
    """
    if not is_season_active(now):
        raise SeasonClosed('mezhsezon')
    results: list[tuple[int, ThrowResolution]] = []
    for target in targets:
        if int(target.tg_id) == int(caster.tg_id):
            continue
        resolution = run_single(caster, target, now, rng, config,
                                chat_participants=participants,
                                register_cooldown=False)
        results.append((int(target.tg_id), resolution))
    return MassResolution(targets=results)


# ---------------------------------------------------------------------------
# Агрегаты (для отчётов и тестов; не меняют профили)
# ---------------------------------------------------------------------------

def compute_energy(outcome: Outcome, *, target_was_frozen: bool,
                   effect_is_new: bool = False,
                   config: Config = DEFAULT_CONFIG) -> EnergyResult:
    """Энергия за один бросок (утверждено 2026-12-15)."""
    result = EnergyResult()
    if outcome is Outcome.FREEZE:
        if not target_was_frozen:
            result.total += config.energy_per_freeze
            result.reasons.append('target_unfrozen_freeze')
        if effect_is_new:
            result.total += config.energy_new_effect_bonus
            result.reasons.append('effect_new')
    return result


def compute_xp(outcome: Outcome, config: Config = DEFAULT_CONFIG) -> XpResult:
    """Опыт за бросок: +10 бросающему и +5 цели за попадание (утверждено 2026-12-15)."""
    if outcome is Outcome.FREEZE:
        return XpResult(caster=config.xp_attacker, target=config.xp_target)
    return XpResult()


def ranked_targets(candidates: Sequence[Profile]) -> list[Profile]:
    return ordered_targets(candidates)


def relation_matches(candidate_xp: int, caster_xp: int, relation: str | None) -> bool:
    return xp_matches_relation(candidate_xp, caster_xp, relation)
