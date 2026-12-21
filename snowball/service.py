"""«Снежки» — доменный сервис команд: ядро + хранилище + идемпотентность.

Этап C плана: «Если команда из бота и Mini App меняет одну запись, обе должны
вызывать один серверный доменный сервис». Этот модуль — такой сервис:

- берёт профили из `SnowballStore`, применяет правила `snowball.core`;
- пишет изменённые профили через CAS (`replace_profile_cas` по `revision`),
  чтобы две конкурентные команды не потратили один снежок дважды и не выдали
  двойную награду: при проигранной гонке команда перечитывает профили и
  переигрывает розыгрыш (журнал и участие пишутся только после успешной
  записи профилей, а профили ядра мутируются лишь в памяти);
- идемпотентность: ключ команды (`tg_update:{update_id}` для Telegram,
  `app:{tg_id}:{action}:{target}:{season_id}` для Mini App) занимается один
  раз; повтор возвращает кэшированный ответ; при отказе команды (ошибка
  правил, профиль не изменён) ключ освобождается.

Модуль не импортирует aiogram, motor и aiohttp: только `snowball.*`. Время,
RNG и язык ответа передаются вызывающей стороной.
"""
from __future__ import annotations

from .languages import available_ui_languages

import asyncio
import logging
import random
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Callable, Sequence

from . import achievements, core
from .models import (
    BRANCH_TITLES,
    BRANCH_UNITS,
    DEFAULT_CONFIG,
    UPGRADE_BRANCHES,
    UPGRADE_LEVEL_SHAPE,
    UPGRADE_STEPS,
    BoycottedPlayer,
    Config,
    InvalidCommand,
    NoTargetsAvailable,
    Outcome,
    Profile,
    SeasonClosed,
    SnowballError,
    active_branch_steps,
    branch_step_gain,
    branch_step_price,
    build_hours_for_step,
    effective_capacity,
    effective_production_rate,
    is_level_end_step,
    level_for_steps,
)
from .store import SnowballStore, journal_event

logger = logging.getLogger(__name__)

#: Сколько раз переигрывать команду при проигранной CAS-гонке.
MAX_CAS_ATTEMPTS = 5
#: Пауза между попытками (секунды); растёт линейно.
CAS_RETRY_DELAY = 0.005


class RaceExhausted(SnowballError):
    """Не удалось записать результат после `MAX_CAS_ATTEMPTS` гонок подряд."""


def tg_update_key(update_id: int) -> str:
    """Ключ идемпотентности Telegram-команды (утверждено 2026-12-15)."""
    return f'tg_update:{int(update_id)}'


def app_key(tg_id: int, action: str, target_tg_id: int | None, season_id: int,
            request_id: str | None = None) -> str:
    """Ключ идемпотентности действия Mini App (протокол §10).

    `request_id` — одноразовый идентификатор нажатия от клиента (решение
    владельца 2026-12-15): повтор того же нажатия (повторная отправка, ретрай
    сети) попадает в тот же ключ и получает кэш, новое нажатие — новый ключ.
    Без `request_id` — базовый ключ протокола (однократное действие).
    """
    target = 'self' if target_tg_id is None else str(int(target_tg_id))
    base = f'app:{int(tg_id)}:{action}:{target}:{int(season_id)}'
    if request_id:
        return f'{base}:{request_id}'
    return base


def _utc_now() -> float:
    return datetime.now(timezone.utc).timestamp()


def _single_outcomes(resolution: 'core.ThrowResolution') -> list[str]:
    """Исходы одного снежка для журнала (§11): для контратаки — оба броска."""
    outcomes = [resolution.outcome.value]
    if resolution.outcome is Outcome.COUNTER and resolution.counter_outcome is not None:
        outcomes.append(resolution.counter_outcome.value)
    return outcomes


@dataclass
class CommandReport:
    """Итог команды для рендера ответа и кэша идемпотентности."""

    kind: str
    outcome: str
    outcomes: list[str] = field(default_factory=list)
    salvo_size: int = 1
    applied: bool = True
    target_tg_id: int | None = None
    dodge_target_tg_id: int | None = None
    dodge_outcome: str | None = None
    dodge_applied: bool = True
    dodge_effect_id: str | None = None
    counter_outcome: str | None = None
    counter_applied: bool = True
    counter_effect_id: str | None = None
    effect_id: str | None = None
    freeze_seconds: float | None = None
    dodge_freeze_seconds: float | None = None
    counter_freeze_seconds: float | None = None
    energy_granted: int = 0
    xp_caster: int = 0
    xp_target: int = 0
    xp_others: dict[str, int] = field(default_factory=dict)
    cooldown_registered: bool = False
    stock_left: int | None = None
    replayed: bool = False
    per_target: list[dict[str, Any]] = field(default_factory=list)
    #: Новые достижения бросающего за эту команду (id из реестра) — строка
    #: «🏅 Достижение: …» в ответе чата (решение владельца 2026-12-20).
    unlocked: list[str] = field(default_factory=list)
    #: Комбо «тройная упаковка»: стак жертвы вырос до полного — реплика
    #: в отчёте (решение владельца 2026-12-20). Пусто, если комбо не было.
    combo_effect_ids: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return {
            'kind': self.kind, 'outcome': self.outcome, 'outcomes': list(self.outcomes),
            'salvo_size': self.salvo_size, 'applied': bool(self.applied),
            'target_tg_id': self.target_tg_id,
            'dodge_target_tg_id': self.dodge_target_tg_id,
            'dodge_outcome': self.dodge_outcome,
            'dodge_applied': bool(self.dodge_applied),
            'dodge_effect_id': self.dodge_effect_id,
            'counter_outcome': self.counter_outcome,
            'counter_applied': bool(self.counter_applied),
            'counter_effect_id': self.counter_effect_id,
            'effect_id': self.effect_id,
            'freeze_seconds': self.freeze_seconds,
            'dodge_freeze_seconds': self.dodge_freeze_seconds,
            'counter_freeze_seconds': self.counter_freeze_seconds,
            'energy_granted': self.energy_granted, 'xp_caster': self.xp_caster,
            'xp_target': self.xp_target, 'xp_others': dict(self.xp_others),
            'cooldown_registered': self.cooldown_registered,
            'stock_left': self.stock_left, 'replayed': False,
            'per_target': list(self.per_target),
            'unlocked': list(self.unlocked),
            'combo_effect_ids': list(self.combo_effect_ids),
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> 'CommandReport':
        return cls(
            kind=data.get('kind', 'single'),
            outcome=data.get('outcome', Outcome.MISS.value),
            outcomes=list(data.get('outcomes') or []),
            salvo_size=int(data.get('salvo_size') or 1),
            applied=bool(data.get('applied', True)),
            target_tg_id=data.get('target_tg_id'),
            dodge_target_tg_id=data.get('dodge_target_tg_id'),
            dodge_outcome=data.get('dodge_outcome'),
            dodge_applied=bool(data.get('dodge_applied', True)),
            dodge_effect_id=data.get('dodge_effect_id'),
            counter_outcome=data.get('counter_outcome'),
            counter_applied=bool(data.get('counter_applied', True)),
            counter_effect_id=data.get('counter_effect_id'),
            effect_id=data.get('effect_id'),
            freeze_seconds=data.get('freeze_seconds'),
            dodge_freeze_seconds=data.get('dodge_freeze_seconds'),
            counter_freeze_seconds=data.get('counter_freeze_seconds'),
            energy_granted=int(data.get('energy_granted') or 0),
            xp_caster=int(data.get('xp_caster') or 0),
            xp_target=int(data.get('xp_target') or 0),
            xp_others={str(k): int(v) for k, v in (data.get('xp_others') or {}).items()},
            cooldown_registered=bool(data.get('cooldown_registered')),
            stock_left=data.get('stock_left'),
            replayed=False,
            per_target=list(data.get('per_target') or []),
            unlocked=list(data.get('unlocked') or []),
            combo_effect_ids=list(data.get('combo_effect_ids') or []),
        )


class SnowballService:
    """Единый серверный сервис «Снежков» для бота и Mini App (Этап C)."""

    def __init__(self, store: SnowballStore, config: Config = DEFAULT_CONFIG, *,
                 rng_factory: Callable[[], Any] | None = None,
                 clock: Callable[[], float] | None = None):
        self.store = store
        self.config = config
        self._rng_factory = rng_factory or (lambda: random.Random())
        self._clock = clock or _utc_now
        self._locks: dict[str, asyncio.Lock] = {}
        self._purged_season: int | None = None

    # ------------------------------------------------------------------
    # Вспомогательное
    # ------------------------------------------------------------------

    def now(self) -> float:
        return float(self._clock())

    def _lock_for(self, tg_id: int, season_id: int) -> asyncio.Lock:
        key = f'{int(tg_id)}:{int(season_id)}'
        lock = self._locks.get(key)
        if lock is None:
            lock = self._locks[key] = asyncio.Lock()
        return lock

    async def _lazy_purge(self, season_id: int) -> None:
        """Ленивая очистка прошлых сезонов: один раз на сезон за процесс.

        Дубль фоновой задачи 1 мая 00:05 UTC (`app_setup.purge_snowball_old_seasons`):
        если бот не был запущен в момент смены сезона, первый же запрос к игре
        в новом сезоне удалит состояние прошлых сезонов (архива нет, §3).
        Ошибка очистки не мешает самому запросу.
        """
        if self._purged_season == int(season_id):
            return
        try:
            await self.store.purge_seasons_before(season_id)
            self._purged_season = int(season_id)
        except Exception:  # noqa: BLE001 - очистка best-effort, запрос важнее
            logger.exception('Снежки: ленивая очистка прошлых сезонов не удалась')

    async def _ensure_season(self, now: float) -> int:
        season_id = core.season_id_for(now)
        if season_id is None:
            raise SeasonClosed('mezhsezon')
        return season_id

    async def _load_profile(self, tg_id: int, season_id: int, now: float, *,
                            language: str = 'ru'
                            ) -> tuple[Profile, int | None]:
        """Профиль сезона + ревизия документа (`None` — профиля ещё нет).

        Новый профиль получает язык из прошлых сезонов (переживает сброс, §3)
        и догоняет состояние (`warm_profile`) — производство, лепка, эффект.
        """
        profile, revision, _ = await self._load_profile_with_changes(
            tg_id, season_id, now, language=language)
        return profile, revision

    async def _load_profile_with_changes(self, tg_id: int, season_id: int,
                                         now: float, *, language: str = 'ru'
                                         ) -> tuple[Profile, int | None, bool]:
        """То же, что `_load_profile`, плюс признак «догон изменил профиль»."""
        found = await self.store.get_profile_with_revision(tg_id, season_id)
        old_language: str | None = None
        if found is not None:
            profile, revision = found
        else:
            profile = core.new_profile(tg_id, season_id, now, self.config,
                                       language=language)
            old_language = await self.store.get_language(tg_id)
            if old_language:
                profile.language = old_language
            revision = None
        before = (profile.stock, profile.last_production_at, profile.frozen_until,
                  profile.manual_craft, profile.effect, profile.build)
        core.warm_profile(profile, now, self.config)
        after = (profile.stock, profile.last_production_at, profile.frozen_until,
                 profile.manual_craft, profile.effect, profile.build)
        # Язык прошлого сезона уже перенесён — можно убрать прошлые сезоны.
        await self._lazy_purge(season_id)
        return profile, revision, before != after

    async def _write_profile(self, profile: Profile, revision: int | None,
                             now: float) -> int | None:
        """CAS-запись профиля: новая ревизия или `None` при конфликте/гонке."""
        profile.updated_at = now
        if revision is None:
            if await self.store.insert_profile(profile, revision=0):
                return 0
            return None
        return await self.store.replace_profile_cas(profile, revision)

    async def _sleep_retry(self, attempt: int) -> None:
        if CAS_RETRY_DELAY > 0:
            await asyncio.sleep(CAS_RETRY_DELAY * (attempt + 1))

    async def _compensate(self, written: list[tuple[Profile, int | None, int]]) -> None:
        """Откатить уже записанные профили команды, если часть записи не удалась.

        `written` — список `(профиль-до, ревизия-до, новая-ревизия)`. Профиль,
        которого раньше не было (`ревизия-до is None`), удаляется; существовавший
        восстанавливается CAS-записью по новой ревизии. Ошибки отката не
        поднимаются: команда всё равно переигрывается с чтения свежих состояний.
        """
        for before, revision_before, new_revision in reversed(written):
            try:
                if revision_before is None:
                    await self.store.profiles.delete_one(
                        {'tg_id': int(before.tg_id),
                         'season_id': int(before.season_id),
                         'revision': int(new_revision)})
                else:
                    await self.store.replace_profile_cas(before, new_revision)
            except Exception:  # noqa: BLE001 - откат best-effort, повтор безопасен
                pass

    async def _write_checked(self, profile: Profile, revision: int | None, now: float,
                             written: list[tuple[Profile, int | None, int]],
                             snapshot: Profile) -> int | None:
        """CAS-запись с запоминанием «до» для возможного отката.

        `snapshot` — копия профиля до изменений команды: ею восстанавливается
        документ, если запись другого участника команды проиграет гонку.
        """
        profile.updated_at = now
        if revision is None:
            if await self.store.insert_profile(profile, revision=0):
                written.append((snapshot, None, 0))
                return 0
            return None
        new_revision = await self.store.replace_profile_cas(profile, revision)
        if new_revision is None:
            return None
        written.append((snapshot, revision, new_revision))
        return new_revision

    async def _write_mass_bookkeeping(self, events: list[dict[str, Any]],
                                      touched: set[int], *, chat_id: int,
                                      season_id: int, now: float) -> None:
        await self.store.add_journal_events(events)
        for tg_id in touched:
            await self.store.touch_participant(tg_id, chat_id, season_id, now)

    async def _bookkeeping_safe(self, coro: Any) -> None:
        """Журнал/участие — после записи профилей и best-effort.

        Награды и запас уже записаны CAS-записями; сбой журнала не должен
        освобождать ключ команды и позволять повторить бросок с двойной
        наградой. Ошибка логируется, команда остаётся выполненной.
        """
        try:
            await coro
        except Exception:  # noqa: BLE001 - best-effort после успешной записи
            logger.exception('Снежки: не удалось записать журнал/участие')

    # ------------------------------------------------------------------
    # Публичное чтение (для Mini App и /крепость)
    # ------------------------------------------------------------------

    async def get_state(self, tg_id: int, *, now: float | None = None,
                        language: str = 'ru', username: str | None = None,
                        display_name: str | None = None) -> dict[str, Any]:
        """Минимальное состояние крепости: только своё, без журнала других."""
        moment = self.now() if now is None else float(now)
        season_id = core.season_id_for(moment)
        if season_id is None:
            old_language = await self.store.get_language(tg_id)
            return {'ok': True, 'season_active': False, 'season_id': None,
                    'language': old_language or language,
                    'server_now': float(moment),
                    'next_season_start': core.next_season_start(moment)}
        async with self._lock_for(tg_id, season_id):
            profile, revision, warmed = await self._load_profile_with_changes(
                tg_id, season_id, moment, language=language)
            changed = revision is None or warmed
            if username is not None or display_name is not None:
                changed = core.refresh_name(profile, moment, username=username,
                                            display_name=display_name,
                                            config=self.config) or changed
            # Заслуженные достижения (например, накопленные до выпуска фичи)
            # выдаются при чтении состояния — списком `achievements_unlocked`.
            changed = bool(achievements.unlock(profile, moment)) or changed
            if changed and await self._write_profile(profile, revision, moment) is None:
                # Кто-то записал профиль параллельно — показываем свежее состояние.
                fresh = await self._load_profile(tg_id, season_id, moment,
                                                 language=language)
                profile = fresh[0]
            # Предпочтение — источник истины. Профиль и настройка записываются
            # раздельно: при сбое второй записи старый выбор нельзя подменить
            # частично обновлённым профилем. На диск здесь это не записываем.
            preferred_language = await self.store.get_language(tg_id)
            if preferred_language:
                profile.language = preferred_language
        return self._state_view(profile, moment)

    def effect_title(self, effect_id: str | None, language: str = 'ru') -> str | None:
        """Название смешного эффекта из реестра на языке интерфейса."""
        if not effect_id:
            return None
        effect = self.config.effect_by_id(effect_id)
        if effect is None:
            return str(effect_id)
        return effect.title_en if language == 'en' else effect.title_ru

    def _branch_view(self, profile: Profile, branch: str, now: float,
                     language: str = 'ru') -> dict[str, Any]:
        """Карточка постройки для Mini App: шаг, уровень, что даёт следующий шаг."""
        steps = profile.branch_steps(branch)
        active_steps = active_branch_steps(profile, branch, now)
        price = branch_step_price(steps, self.config.upgrade_prices)
        next_step = (steps + 1) if price is not None else None
        build = (profile.build if profile.build
                 and profile.build.get('branch') == branch
                 and profile.pending_build(now) else None)
        title_ru, title_en = BRANCH_TITLES.get(branch, (branch, branch))
        view: dict[str, Any] = {
            'key': branch,
            'title': title_en if language == 'en' else title_ru,
            'unit': BRANCH_UNITS.get(branch, ''),
            'step': steps,
            'max_step': UPGRADE_STEPS,
            'level': level_for_steps(steps),
            'max_level': len(UPGRADE_LEVEL_SHAPE),
            'effect': branch_step_gain(branch, active_steps, self.config.upgrade_gains),
            'next_step': next_step,
            'next_price': price,
            'next_gain': (float(self.config.upgrade_gains.get(branch, ())[steps])
                          if next_step is not None
                          and steps < len(self.config.upgrade_gains.get(branch, ()))
                          else None),
            'next_effect': (branch_step_gain(branch, active_steps + 1,
                                             self.config.upgrade_gains)
                            if next_step is not None else None),
            'next_level': (level_for_steps(next_step)
                           if next_step is not None else level_for_steps(steps)),
            'next_is_jump': bool(next_step is not None and is_level_end_step(next_step)),
            'next_build_hours': (build_hours_for_step(next_step, self.config.upgrade_build_hours)
                                 if next_step is not None else 0.0),
            'building': bool(build),
            'build_ends_at': (float(build['ends_at']) if build else None),
        }
        if branch == 'polygon':
            effect = (self.config.polygon_effect_at_step(next_step)
                      if next_step is not None else None)
            view['next_effect_id'] = effect.id if effect is not None else None
            view['next_effect_title'] = (
                (effect.title_en if language == 'en' else effect.title_ru)
                if effect is not None else None)
        return view

    def _state_view(self, profile: Profile, now: float) -> dict[str, Any]:
        seconds_to_next = 0.0
        next_snowball_at = None
        language = profile.language
        capacity = effective_capacity(self.config, profile, now)
        rate = effective_production_rate(self.config, profile, now)
        if capacity > profile.stock and rate > 0:
            next_snowball_at = float(profile.last_production_at) + 1.0 / rate
            seconds_to_next = max(0.0, next_snowball_at - float(now))
        pending_build = profile.pending_build(now)
        craft = profile.manual_craft
        craft_ends = None
        if craft:
            craft_ends = float(craft['started_at']) + float(craft['duration_ms']) / 1000.0
        active_effect = profile.active_effect(now)
        season_start, season_end = core.season_bounds(profile.season_id)
        return {
            'ok': True,
            'season_active': True,
            'season_id': profile.season_id,
            'season_start': season_start,
            'season_end': season_end,
            'server_now': float(now),
            'next_season_start': core.next_season_start(now),
            'tg_id': profile.tg_id,
            'language': profile.language,
            'display_name': profile.display_name,
            'username': profile.username,
            'stock': profile.stock,
            'capacity': capacity,
            'production_rate': rate,
            'last_production_at': profile.last_production_at,
            'seconds_to_next_snowball': seconds_to_next,
            'next_snowball_at': next_snowball_at,
            'manual_craft': ({'started_at': craft['started_at'],
                              'duration_ms': craft['duration_ms'],
                              'ends_at': craft_ends} if craft else None),
            'frozen_until': profile.frozen_until if profile.is_frozen(now) else None,
            'is_frozen': profile.is_frozen(now),
            'effect': active_effect,
            'effect_title': self.effect_title(
                active_effect.get('id') if active_effect else None, profile.language),
            # Стак эффектов жертвы: свежий первый (решение владельца 2026-12-20),
            # полный список — только в Mini App.
            'effects': [{'id': str(entry['id']), 'until': float(entry['until'])}
                        for entry in reversed(profile.active_effects(now))],
            'seasonal_xp': profile.seasonal_xp,
            'energy': profile.energy,
            'rank': profile.rank,
            'upgrades': profile.upgrades,
            'branches': [self._branch_view(profile, branch, now, language)
                         for branch in UPGRADE_BRANCHES],
            'build': ({'branch': pending_build['branch'],
                       'step': int(pending_build['step']),
                       'started_at': float(pending_build['started_at']),
                       'ends_at': float(pending_build['ends_at'])}
                      if pending_build else None),
            'seen_effects': list(profile.seen_effects),
            'achievements_unlocked': achievements.unlocked_ids(profile),
            'achievements_total': len(achievements.ACHIEVEMENTS),
            'fortress_visible': profile.fortress_visible,
        }

    async def set_language(self, tg_id: int, language: str, *,
                           now: float | None = None,
                           username: str | None = None,
                           display_name: str | None = None) -> dict[str, Any]:
        """Сохранить язык интерфейса Mini App в профиле игрока (Этап E).

        Явный выбор записывается отдельно от сезонных данных; профиль сезона
        тоже обновляется, если он есть. В межсезонье профиль не создаётся.
        Язык переживает сезонный сброс (протокол §3). Возвращает состояние
        (`_state_view`) либо межсезонный ответ с выбранным языком.
        """
        if language not in available_ui_languages():
            raise InvalidCommand('bad_language', 'язык недоступен')
        moment = self.now() if now is None else float(now)
        season_id = core.season_id_for(moment)
        if season_id is None:
            await self.store.set_language(tg_id, language, now=moment)
            return {'ok': True, 'season_active': False, 'season_id': None,
                    'language': language, 'server_now': float(moment),
                    'next_season_start': core.next_season_start(moment)}
        for attempt in range(MAX_CAS_ATTEMPTS):
            async with self._lock_for(tg_id, season_id):
                profile, revision, _ = await self._load_profile_with_changes(
                    tg_id, season_id, moment, language=language)
                original_language = await self.store.get_language(tg_id)
                if original_language is None:
                    original_language = profile.language if revision is not None else 'ru'
                await self.store.ensure_language_preference(tg_id, original_language)
                profile.language = language
                if username is not None or display_name is not None:
                    core.refresh_name(profile, moment, username=username,
                                      display_name=display_name,
                                      config=self.config)
                if await self._write_profile(profile, revision, moment) is not None:
                    await self.store.save_language_preference(tg_id, language, now=moment)
                    return self._state_view(profile, moment)
            await self._sleep_retry(attempt)
        raise RaceExhausted('set_language_race')

    async def fortress_overview(self, viewer_tg_id: int, target_tg_id: int,
                                *, now: float | None = None) -> dict[str, Any]:
        """Безопасная карточка крепости: чужие ресурсы и журнал не раскрываются.

        Только существующий профиль текущего сезона; просмотр не создаёт и не
        записывает профиль. Догон таймеров выполняется на локальной копии.
        """
        moment = self.now() if now is None else float(now)
        season_id = core.current_season(moment)
        profile = await self.store.get_profile(int(target_tg_id), season_id)
        if profile is None:
            return {'status': 'not_found'}
        own = int(viewer_tg_id) == int(target_tg_id)
        if not own and not profile.fortress_visible:
            return {'status': 'hidden'}
        core.warm_profile(profile, moment, self.config)
        effect = profile.active_effect(moment)
        branches = []
        for branch in UPGRADE_BRANCHES:
            steps = active_branch_steps(profile, branch, moment)
            building = bool(profile.pending_build(moment) and profile.build.get('branch') == branch)
            branches.append({'title': BRANCH_TITLES[branch][0], 'level': level_for_steps(steps),
                             'steps': steps, 'building': building})
        result = {
            'status': 'ok', 'own': own, 'display_name': profile.display_name,
            'username': profile.username, 'seasonal_xp': int(profile.seasonal_xp),
            'freeze_seconds': max(0.0, float(profile.frozen_until) - moment)
                              if profile.is_frozen(moment) else 0,
            'effect_title': self.effect_title(effect.get('id'), 'ru') if effect else None,
            'effect_seconds': max(0.0, float(effect.get('until', moment)) - moment)
                              if effect else 0,
            'branches': branches,
            # Достижения видны и в чужой карточке — как сезонный опыт.
            'achievements_unlocked': int(len(profile.achievements or {})),
            'achievements_total': len(achievements.ACHIEVEMENTS),
        }
        if own:
            result['stock'] = int(profile.stock)
            result['capacity'] = effective_capacity(self.config, profile, moment)
            result['energy'] = int(profile.energy)
        return result

    async def latest_chat_id(self, tg_id: int, *, now: float | None = None
                             ) -> int | None:
        """Последняя беседа сезона, где игрок бросал или получал снежки."""
        moment = self.now() if now is None else float(now)
        season_id = core.season_id_for(moment)
        if season_id is None:
            return None
        return await self.store.latest_participant_chat(tg_id, season_id)

    async def latest_chat_top(self, tg_id: int, *, now: float | None = None,
                              limit: int = 10) -> dict[str, Any]:
        """Локальный топ последней беседы игрока (Mini App, без выбора чата)."""
        moment = self.now() if now is None else float(now)
        chat_id = await self.latest_chat_id(tg_id, now=moment)
        if chat_id is None:
            return {'chat_id': None, 'entries': []}
        entries = await self.chat_top(chat_id, now=moment, limit=limit)
        return {'chat_id': chat_id, 'entries': entries}

    async def get_journal(self, tg_id: int, *, chat_id: int | None = None,
                          now: float | None = None, limit: int = 50
                          ) -> list[dict[str, Any]]:
        """Журнал сезона: свой (по бросающему) или по беседе (для топа/крепости)."""
        moment = self.now() if now is None else float(now)
        season_id = core.season_id_for(moment)
        if season_id is None:
            return []
        if chat_id is not None:
            events = await self.store.list_journal(season_id, chat_id=chat_id,
                                                   limit=limit)
        else:
            events = await self.store.list_journal(season_id, caster_tg_id=int(tg_id),
                                                   limit=limit)
        return [self._journal_view(event) for event in events]

    @staticmethod
    def _journal_view(event: dict[str, Any]) -> dict[str, Any]:
        return {key: event.get(key) for key in (
            'season_id', 'chat_id', 'caster_tg_id', 'target_tg_id', 'kind',
            'salvo_size', 'outcomes', 'strongest_outcome', 'effect',
            'energy_granted', 'energy_reason', 'created_at')}

    async def chat_top(self, chat_id: int, *, now: float | None = None,
                       limit: int = 10) -> list[dict[str, Any]]:
        """Локальный топ беседы по сезону: только бросавшие/получавшие снежки."""
        moment = self.now() if now is None else float(now)
        season_id = core.season_id_for(moment)
        if season_id is None:
            return []
        profiles = await self.store.chat_top(chat_id, season_id, limit=limit)
        return [{
            'tg_id': profile.tg_id,
            'display_name': profile.display_name,
            'username': profile.username,
            'seasonal_xp': profile.seasonal_xp,
            'rank': profile.rank,
        } for profile in profiles]

    async def profile_names(self, tg_ids: Sequence[int]) -> dict[int, dict[str, str | None]]:
        """Кэш имён профилей сезона (для подписей в ответах бота)."""
        season_id = core.season_id_for(self.now())
        if season_id is None:
            return {}
        profiles = await self.store.get_profiles(list(tg_ids), season_id)
        return {int(profile.tg_id): {'display_name': profile.display_name,
                                     'username': profile.username}
                for profile in profiles}

    async def achievements_view(self, tg_id: int, *, now: float | None = None,
                                language: str = 'ru') -> dict[str, Any]:
        """Свои достижения сезона для бота и Mini App.

        Чтение с догоном: заслуженные, но не выданные достижения (например,
        накопленные до выпуска фичи XP/эффекты) выдаются здесь же и сохраняются
        — как `get_state` догоняет производство. В межсезонье список пуст,
        профиль не создаётся.
        """
        moment = self.now() if now is None else float(now)
        season_id = core.season_id_for(moment)
        if season_id is None:
            old_language = await self.store.get_language(tg_id)
            return {
                'ok': True, 'season_active': False, 'season_id': None,
                'language': old_language or language,
                'server_now': float(moment),
                'next_season_start': core.next_season_start(moment),
                'unlocked_count': 0, 'total': len(achievements.ACHIEVEMENTS),
                'unlocked': [], 'achievements': [],
            }
        async with self._lock_for(tg_id, season_id):
            profile, revision, warmed = await self._load_profile_with_changes(
                tg_id, season_id, moment, language=language)
            gained = achievements.unlock(profile, moment)
            if (gained or revision is None or warmed) and \
                    await self._write_profile(profile, revision, moment) is None:
                # Кто-то записал профиль параллельно — показываем свежее состояние.
                fresh = await self._load_profile(tg_id, season_id, moment,
                                                 language=language)
                profile = fresh[0]
            preferred_language = await self.store.get_language(tg_id)
            if preferred_language:
                profile.language = preferred_language
        summary = achievements.summary(profile, profile.language)
        return {
            'ok': True, 'season_active': True, 'season_id': season_id,
            'server_now': float(moment),
            'next_season_start': core.next_season_start(moment),
            'language': profile.language,
            **summary,
        }

    # ------------------------------------------------------------------
    # Прокачка: покупка подуровня постройки (Mini App, дизайн v3)
    # ------------------------------------------------------------------

    async def buy_upgrade(self, tg_id: int, branch: str, *,
                          now: float | None = None, language: str = 'ru',
                          command_key: str | None = None,
                          username: str | None = None,
                          display_name: str | None = None) -> dict[str, Any]:
        """Купить следующий подуровень ветки за Энергию (идемпотентно по ключу).

        Возвращает состояние крепости (`_state_view`): в нём все карточки
        построек, активный заказ стройки и остаток Энергии. Ошибки правил —
        `InvalidCommand` с кодом (`bad_branch`, `branch_complete`,
        `build_in_progress`, `not_enough_energy`) или `SeasonClosed`.
        """
        moment = self.now() if now is None else float(now)
        season_id = await self._ensure_season(moment)
        repeated = await self._begin_state_command(command_key, moment,
                                                   caster_tg_id=tg_id)
        if repeated is not None:
            return repeated
        try:
            for attempt in range(MAX_CAS_ATTEMPTS):
                async with self._lock_for(tg_id, season_id):
                    profile, revision = await self._load_profile(
                        tg_id, season_id, moment, language=language)
                    if username is not None or display_name is not None:
                        core.refresh_name(profile, moment, username=username,
                                          display_name=display_name,
                                          config=self.config)
                    core.buy_upgrade(profile, branch, moment, self.config)
                    # Достижения («первый кирпич», «ветка на максимум» и т.п.)
                    # выдаются той же записью, что и покупка.
                    achievements.unlock(profile, moment)
                    if await self._write_profile(profile, revision, moment) is not None:
                        state = self._state_view(profile, moment)
                        break
                await self._sleep_retry(attempt)
            else:
                raise RaceExhausted('upgrade_race')
        except BaseException:
            if command_key:
                await self.store.release_command(command_key)
            raise
        if command_key:
            await self.store.complete_command(command_key, state)
        return state

    # ------------------------------------------------------------------
    # Ручная лепка (Mini App, синхронно)
    # ------------------------------------------------------------------

    async def start_manual_craft(self, tg_id: int, *, now: float | None = None,
                                 language: str = 'ru',
                                 command_key: str | None = None) -> dict[str, Any]:
        """Запустить ручную лепку (Mini App). С ключом команды — идемпотентно."""
        moment = self.now() if now is None else float(now)
        season_id = await self._ensure_season(moment)
        repeated = await self._begin_state_command(command_key, moment,
                                                   caster_tg_id=tg_id)
        if repeated is not None:
            return repeated
        try:
            async with self._lock_for(tg_id, season_id):
                profile, revision = await self._load_profile(tg_id, season_id, moment,
                                                             language=language)
                if profile.manual_craft:
                    raise InvalidCommand('manual_craft_active', 'лепка уже идёт')
                core.start_manual_craft(profile, moment, self.config)
                if await self._write_profile(profile, revision, moment) is None:
                    raise RaceExhausted('manual_craft_race')
            state = self._state_view(profile, moment)
        except BaseException:
            if command_key:
                await self.store.release_command(command_key)
            raise
        if command_key:
            await self.store.complete_command(command_key, state)
        return state

    async def collect_manual_craft(self, tg_id: int, *, now: float | None = None,
                                   language: str = 'ru',
                                   command_key: str | None = None) -> dict[str, Any]:
        """Догон лепки при чтении (без таймеров): завершилась — +1 и −10 с."""
        moment = self.now() if now is None else float(now)
        season_id = core.season_id_for(moment)
        if season_id is None:
            return {'ok': True, 'season_active': False}
        async with self._lock_for(tg_id, season_id):
            profile, revision, warmed = await self._load_profile_with_changes(
                tg_id, season_id, moment, language=language)
            completed = core.apply_manual_craft(profile, moment, self.config)
            # Выдача при любом поводе к записи: завершённую лепку мог закрыть
            # уже `warm` при чтении — счётчик `crafted` вырос не в `completed`.
            gained = achievements.unlock(profile, moment)
            if completed or warmed or gained or revision is None:
                if await self._write_profile(profile, revision, moment) is None:
                    fresh = await self._load_profile(tg_id, season_id, moment,
                                                     language=language)
                    profile = fresh[0]
        return self._state_view(profile, moment)

    async def set_fortress_visibility(self, tg_id: int, visible: bool, *,
                                       now: float | None = None,
                                       language: str = 'ru',
                                       command_key: str | None = None,
                                       username: str | None = None,
                                       display_name: str | None = None
                                       ) -> dict[str, Any]:
        """Приватность крепости: `+креп` / `-креп` (концепт §3, один MVP-флаг).

        Возвращает состояние крепости (`_state_view`) с `fortress_visible`.
        С ключом команды — идемпотентно, как ручная лепка Mini App.
        """
        moment = self.now() if now is None else float(now)
        season_id = await self._ensure_season(moment)
        repeated = await self._begin_state_command(command_key, moment,
                                                   caster_tg_id=tg_id)
        if repeated is not None:
            return repeated
        try:
            async with self._lock_for(tg_id, season_id):
                profile, revision = await self._load_profile(
                    tg_id, season_id, moment, language=language)
                if username is not None or display_name is not None:
                    core.refresh_name(profile, moment, username=username,
                                      display_name=display_name,
                                      config=self.config)
                profile.fortress_visible = bool(visible)
                if await self._write_profile(profile, revision, moment) is None:
                    raise RaceExhausted('fortress_visibility_race')
            state = self._state_view(profile, moment)
        except BaseException:
            if command_key:
                await self.store.release_command(command_key)
            raise
        if command_key:
            await self.store.complete_command(command_key, state)
        return state

    # ------------------------------------------------------------------
    # Идемпотентность
    # ------------------------------------------------------------------

    async def _claim(self, command_key: str, now: float, *,
                     caster_tg_id: int | None = None,
                     target_tg_id: int | None = None) -> tuple[bool, dict[str, Any] | None]:
        """Занять ключ команды. При повторе вернуть кэшированный ответ, если готов."""
        claimed = await self.store.claim_command(command_key, now=now,
                                                 caster_tg_id=caster_tg_id,
                                                 target_tg_id=target_tg_id)
        if claimed:
            return True, None
        document = await self.store.get_command(command_key)
        if document and document.get('done') and isinstance(document.get('response'), dict):
            return False, document['response']
        return False, None

    async def _begin_command(self, command_key: str | None, now: float, *,
                             caster_tg_id: int, target_tg_id: int | None = None
                             ) -> CommandReport | None:
        """Занять ключ. Возвращает кэшированный повторный отчёт или `None`."""
        if not command_key:
            return None
        claimed, cached = await self._claim(command_key, now, caster_tg_id=caster_tg_id,
                                            target_tg_id=target_tg_id)
        if claimed:
            return None
        if cached is not None:
            report = CommandReport.from_dict(cached)
            report.replayed = True
            return report
        raise InvalidCommand('command_pending', 'команда уже выполняется')

    async def _begin_state_command(self, command_key: str | None, now: float, *,
                                   caster_tg_id: int) -> dict[str, Any] | None:
        """Занять ключ для команды, возвращающей состояние (лепка Mini App)."""
        if not command_key:
            return None
        claimed, cached = await self._claim(command_key, now,
                                            caster_tg_id=caster_tg_id)
        if claimed:
            return None
        if cached is not None:
            result = dict(cached)
            result['replayed'] = True
            return result
        raise InvalidCommand('command_pending', 'команда уже выполняется')

    # ------------------------------------------------------------------
    # Бойкот (решение владельца 2026-12-21): исключённые из «Снежков» не
    # бросают сами и не попадают ни в одну выборку целей — ни прицельно, ни
    # случайно («рандом»/«в чат N»/жертвы уворота). Проверка — в начале каждой
    # публичной команды броска и при фильтрации пулов внутри ретраев.
    # ------------------------------------------------------------------

    async def _boycott_ids(self) -> set[int]:
        method = getattr(self.store, 'boycott_ids', None)
        if method is None:  # старые fake-сторы в тестах без бойкота
            return set()
        return {int(tg_id) for tg_id in await method()}

    @staticmethod
    def _exclude_boycotted(ids: Sequence[Any] | None,
                           boycotted: set[int]) -> list[Any]:
        """`ids` без бойкотированных (нечисловые записи пропускаем как раньше)."""
        result: list[Any] = []
        for raw_id in ids or ():
            try:
                uid = int(raw_id)
            except (TypeError, ValueError):
                result.append(raw_id)
                continue
            if uid not in boycotted:
                result.append(raw_id)
        return result

    async def _ensure_caster_not_boycotted(self, caster_tg_id: int,
                                           boycotted: set[int]) -> None:
        if int(caster_tg_id) in boycotted:
            raise BoycottedPlayer(caster_tg_id, is_target=False)

    # ------------------------------------------------------------------
    # Прицельный бросок / серия
    # ------------------------------------------------------------------

    async def throw(self, caster_tg_id: int, target_tg_id: int, *,
                    now: float | None = None, count: int = 1,
                    chat_id: int | None = None,
                    chat_participant_ids: Sequence[int] | None = None,
                    command_key: str | None = None, language: str = 'ru',
                    caster_name: tuple[str | None, str | None] | None = None
                    ) -> CommandReport:
        """Прицельный бросок (`count=1`) или серия (`count>1`) по одной цели.

        Порядок (протокол §6–§7): идемпотентность → сезон → self-throw →
        профиль бросающего (заморозка, кулдаун, запас на всё N) → профиль цели
        → розыгрыш → CAS-запись → журнал/участие → ключ.
        """
        moment = self.now() if now is None else float(now)
        season_id = await self._ensure_season(moment)
        if int(caster_tg_id) == int(target_tg_id):
            raise InvalidCommand('self_throw', 'бросок в себя запрещён')
        if count < 1 or count > self.config.salvo_max:
            raise InvalidCommand('bad_salvo',
                                 f'серия должна быть 1..{int(self.config.salvo_max)}')
        # Бойкот проверяем до занятия ключа идемпотентности: после снятия
        # бойкота та же команда (тот же update) сможет выполниться.
        boycotted = await self._boycott_ids()
        await self._ensure_caster_not_boycotted(caster_tg_id, boycotted)
        if int(target_tg_id) in boycotted:
            raise BoycottedPlayer(target_tg_id, is_target=True)
        repeated = await self._begin_command(command_key, moment,
                                             caster_tg_id=caster_tg_id,
                                             target_tg_id=target_tg_id)
        if repeated is not None:
            return repeated
        try:
            report = await self._throw_with_retries(
                caster_tg_id, target_tg_id, moment, season_id=season_id, count=count,
                chat_id=chat_id, chat_participant_ids=chat_participant_ids,
                language=language, caster_name=caster_name)
        except BaseException:
            if command_key:
                await self.store.release_command(command_key)
            raise
        if command_key:
            await self.store.complete_command(command_key, report.to_dict())
        return report

    async def _throw_with_retries(self, caster_tg_id: int, target_tg_id: int,
                                  now: float, *, season_id: int, count: int,
                                  chat_id: int | None,
                                  chat_participant_ids: Sequence[int] | None,
                                  language: str,
                                  caster_name: tuple[str | None, str | None] | None
                                  ) -> CommandReport:
        for attempt in range(MAX_CAS_ATTEMPTS):
            rng = self._rng_factory()
            async with self._lock_for(caster_tg_id, season_id):
                caster, caster_revision = await self._load_profile(
                    caster_tg_id, season_id, now, language=language)
                if caster_name is not None:
                    core.refresh_name(caster, now, username=caster_name[0],
                                      display_name=caster_name[1], config=self.config)
                core.ensure_can_throw(caster, now)
                core.ensure_not_on_cooldown(caster, target_tg_id, now, self.config)
                core.check_stock(caster, count, now, self.config)

                target, target_revision = await self._load_target(
                    target_tg_id, season_id, now, chat_id=chat_id)
                # Пул уворота/контр-снежка — без бойкотированных (цель сюда и
                # так не бойкот: проверена в `throw` до ключа команды).
                pool_ids = self._exclude_boycotted(
                    chat_participant_ids, await self._boycott_ids())
                participant_revisions: dict[int, int | None] = {}
                participants = await self._load_participants(
                    pool_ids, season_id, now, caster, target,
                    revisions=participant_revisions)

                snapshots = {p.tg_id: p.copy() for p in participants}
                snapshots[caster.tg_id] = caster.copy()
                snapshots[target.tg_id] = target.copy()

                if count == 1:
                    resolution = core.run_single(
                        caster, target, now, rng, config=self.config,
                        chat_participants=participants)
                    kind = 'single'
                    outcomes = _single_outcomes(resolution)
                else:
                    resolution = core.run_salvo(
                        caster, target, now, rng, count, config=self.config,
                        chat_participants=participants)
                    kind = 'salvo'
                    outcomes = [outcome.value for outcome in resolution.salvo_outcomes]
                core.spend_stock(caster, count, now, self.config)

                # Достижения: выдать до CAS-записи (см. `_unlock_profiles`).
                ach_profiles: dict[int, Profile] = {
                    int(caster.tg_id): caster,
                    int(target.tg_id): target,
                }
                if resolution.dodge_target_id is not None:
                    dodge_victim = next(
                        (p for p in participants
                         if p.tg_id == resolution.dodge_target_id), None)
                    if dodge_victim is not None:
                        ach_profiles[int(dodge_victim.tg_id)] = dodge_victim
                unlocked = self._unlock_profiles(ach_profiles.values(), now)

                written: list[tuple[Profile, int | None, int]] = []
                if await self._write_checked(caster, caster_revision, now, written,
                                             snapshots[caster.tg_id]) is None:
                    await self._sleep_retry(attempt)
                    continue
                if await self._write_checked(target, target_revision, now, written,
                                             snapshots[target.tg_id]) is None:
                    await self._compensate(written)
                    await self._sleep_retry(attempt)
                    continue
                # Случайная цель уворота — отдельный участник: тоже CAS-запись.
                if resolution.dodge_target_id is not None:
                    victim = next((p for p in participants
                                   if p.tg_id == resolution.dodge_target_id), None)
                    if victim is None or await self._write_checked(
                            victim, participant_revisions.get(victim.tg_id), now,
                            written, snapshots[victim.tg_id]) is None:
                        await self._compensate(written)
                        await self._sleep_retry(attempt)
                        continue

            report = self._build_report(kind=kind, resolution=resolution,
                                        outcomes=outcomes, caster=caster,
                                        target=target, count=count, now=now)
            report.unlocked = list(unlocked.get(int(caster.tg_id), []))
            await self._bookkeeping_safe(
                self._after_throw(caster, target, resolution, outcomes, report,
                                  now, season_id=season_id, chat_id=chat_id,
                                  kind=kind, salvo_size=count))
            return report
        raise RaceExhausted('throw_race')

    async def _load_target(self, target_tg_id: int, season_id: int, now: float, *,
                           chat_id: int | None) -> tuple[Profile, int | None]:
        """Цель броска: профиль сезона (создаётся в беседе; в личке — только известная)."""
        found = await self.store.get_profile_with_revision(target_tg_id, season_id)
        if found is not None:
            target, revision = found
            core.warm_profile(target, now, self.config)
            return target, revision
        if chat_id is None and not await self.store.is_known_player(target_tg_id,
                                                                     season_id):
            raise InvalidCommand('unknown_target',
                                 'цель ещё не встречалась в группе')
        target = core.new_profile(target_tg_id, season_id, now, self.config)
        return target, None

    async def _load_participants(self, ids: Sequence[int] | None, season_id: int,
                                 now: float, caster: Profile, target: Profile,
                                 revisions: dict[int, int | None] | None = None
                                 ) -> list[Profile]:
        """Профили участников беседы (для случайной цели уворота).

        `revisions` (если передан) пополняется ревизиями свежих участников —
        чтобы потом CAS-записать случайную цель уворота. Участник истории
        беседы без профиля сезона получает свежий профиль в памяти (ревизия
        `None`): он запишется, только если станет случайной целью уворота.
        """
        if not ids:
            return []
        participants: list[Profile] = []
        known: set[int] = set()
        for profile, revision in await self.store.get_profiles_with_revision(
                ids, season_id):
            known.add(int(profile.tg_id))
            if profile.tg_id == target.tg_id:
                participants.append(target)
            elif profile.tg_id == caster.tg_id:
                participants.append(caster)
            else:
                core.warm_profile(profile, now, self.config)
                if revisions is not None:
                    revisions[profile.tg_id] = revision
                participants.append(profile)
        for raw_id in ids:
            try:
                uid = int(raw_id)
            except (TypeError, ValueError):
                continue
            if uid <= 0 or uid in known or uid in (int(caster.tg_id), int(target.tg_id)):
                continue
            known.add(uid)
            if revisions is not None:
                revisions[uid] = None
            participants.append(core.new_profile(uid, season_id, now, self.config))
        return participants

    @staticmethod
    def _effect_id(resolution: core.ThrowResolution) -> str | None:
        """Эффект, выпавший при попадании: у цели, у цели контр-снежка или уворота."""
        for part in (resolution.target, resolution.counter, resolution.dodge_target):
            if part is not None and part.effect_id:
                return part.effect_id
        return None

    @staticmethod
    def _combo_ids(resolution: core.ThrowResolution) -> list[str]:
        """Стак жертвы, если именно этот бросок собрал полное комбо."""
        for part in (resolution.target, resolution.dodge_target, resolution.counter):
            if part is not None and part.combo_effect_ids:
                return list(part.combo_effect_ids)
        return []

    @staticmethod
    def _freeze_remaining(part: core.TargetResolved | None, now: float) -> float | None:
        if part is None or part.frozen_until_after is None:
            return None
        return max(0.0, part.frozen_until_after - now)

    def _build_report(self, *, kind: str, resolution: core.ThrowResolution,
                      outcomes: list[str], caster: Profile, target: Profile,
                      count: int, now: float) -> CommandReport:
        return CommandReport(
            kind=kind,
            outcome=resolution.outcome.value,
            outcomes=outcomes,
            salvo_size=count,
            applied=(bool(resolution.target.applied)
                     if resolution.target is not None else True),
            target_tg_id=int(target.tg_id),
            dodge_target_tg_id=resolution.dodge_target_id,
            dodge_outcome=(resolution.dodge_target.outcome.value
                           if resolution.dodge_target else None),
            dodge_applied=(bool(resolution.dodge_target.applied)
                           if resolution.dodge_target is not None else True),
            dodge_effect_id=(resolution.dodge_target.effect_id
                             if resolution.dodge_target else None),
            counter_outcome=(resolution.counter_outcome.value
                             if resolution.counter_outcome else None),
            counter_applied=(bool(resolution.counter.applied)
                             if resolution.counter is not None else True),
            counter_effect_id=(resolution.counter.effect_id
                               if resolution.counter else None),
            effect_id=self._effect_id(resolution),
            freeze_seconds=self._freeze_remaining(resolution.target, now),
            dodge_freeze_seconds=self._freeze_remaining(resolution.dodge_target, now),
            counter_freeze_seconds=self._freeze_remaining(resolution.counter, now),
            energy_granted=resolution.energy.total,
            xp_caster=resolution.xp.caster,
            xp_target=resolution.xp.target,
            xp_others={str(k): int(v) for k, v in resolution.xp.others.items()},
            cooldown_registered=resolution.cooldown_registered,
            stock_left=int(caster.stock),
            combo_effect_ids=self._combo_ids(resolution),
        )

    @staticmethod
    def _event_for(*, season_id: int, chat_id: int | None, caster_tg_id: int,
                   target_tg_id: int, kind: str, salvo_size: int,
                   outcomes: Sequence[str], effect: str | None,
                   energy_granted: int, energy_reason: str | None,
                   now: float) -> dict[str, Any]:
        return journal_event(
            season_id=season_id, chat_id=chat_id, caster_tg_id=caster_tg_id,
            target_tg_id=target_tg_id, kind=kind, salvo_size=salvo_size,
            outcomes=list(outcomes),
            strongest_outcome=(outcomes[-1] if outcomes else Outcome.MISS.value),
            effect=effect, energy_granted=energy_granted,
            energy_reason=energy_reason, created_at=now)

    @staticmethod
    def _unlock_profiles(profiles: Any, now: float) -> dict[int, list[str]]:
        """Выдать заслуженные достижения перед CAS-записью профилей.

        Вызывать после розыгрыша (статистика уже накоплена ядром) и до записи:
        выдача сохраняется тем же CAS-документом. При проигранной гонке профили
        перечитываются и выдача применяется заново — `achievements.unlock`
        идемпотентен, дублей не бывает. Возвращает только новые id по tg_id.
        """
        gained: dict[int, list[str]] = {}
        for profile in profiles:
            ids = achievements.unlock(profile, now)
            if ids:
                gained[int(profile.tg_id)] = ids
        return gained

    async def _after_throw(self, caster: Profile, target: Profile,
                           resolution: core.ThrowResolution, outcomes: list[str],
                           report: CommandReport, now: float, *,
                           season_id: int, chat_id: int | None, kind: str,
                           salvo_size: int) -> None:
        """Журнал и участие в чате — после успешной записи профилей."""
        events = [self._event_for(
            season_id=season_id, chat_id=chat_id, caster_tg_id=caster.tg_id,
            target_tg_id=target.tg_id, kind=kind, salvo_size=salvo_size,
            outcomes=outcomes, effect=report.effect_id,
            energy_granted=resolution.energy.total,
            energy_reason=(resolution.energy.reasons[0]
                           if resolution.energy.reasons else None),
            now=now)]
        touched = [caster.tg_id, target.tg_id]
        if resolution.dodge_target_id is not None:
            sub = resolution.dodge_target
            sub_outcome = sub.outcome.value if sub else Outcome.MISS.value
            events.append(self._event_for(
                season_id=season_id, chat_id=chat_id, caster_tg_id=caster.tg_id,
                target_tg_id=resolution.dodge_target_id, kind='single', salvo_size=1,
                outcomes=[sub_outcome], effect=(sub.effect_id if sub else None),
                energy_granted=0, energy_reason=None, now=now))
            touched.append(resolution.dodge_target_id)
        await self.store.add_journal_events(events)
        if chat_id is not None:
            for tg_id in touched:
                await self.store.touch_participant(tg_id, chat_id, season_id, now)

    # ------------------------------------------------------------------
    # Случайные команды: глобальный «рандом» и «в чат N»
    # ------------------------------------------------------------------

    async def throw_random(self, caster_tg_id: int, *, now: float | None = None,
                           relation: str | None = None, chat_id: int | None = None,
                           chat_participant_ids: Sequence[int] | None = None,
                           command_key: str | None = None, language: str = 'ru'
                           ) -> CommandReport:
        """Глобальный «рандом»: случайная размороженная цель, мимо кулдауна,
        с обычным начислением Энергии. Списывает 1 снежок."""
        moment = self.now() if now is None else float(now)
        season_id = await self._ensure_season(moment)
        await self._ensure_caster_not_boycotted(
            caster_tg_id, await self._boycott_ids())
        repeated = await self._begin_command(command_key, moment,
                                             caster_tg_id=caster_tg_id)
        if repeated is not None:
            return repeated
        try:
            report = await self._random_with_retries(
                caster_tg_id, moment, season_id=season_id, relation=relation,
                chat_id=chat_id, chat_participant_ids=chat_participant_ids,
                language=language)
        except BaseException:
            if command_key:
                await self.store.release_command(command_key)
            raise
        if command_key:
            await self.store.complete_command(command_key, report.to_dict())
        return report

    async def _random_with_retries(self, caster_tg_id: int, now: float, *,
                                   season_id: int, relation: str | None,
                                   chat_id: int | None,
                                   chat_participant_ids: Sequence[int] | None,
                                   language: str) -> CommandReport:
        for attempt in range(MAX_CAS_ATTEMPTS):
            rng = self._rng_factory()
            async with self._lock_for(caster_tg_id, season_id):
                caster, caster_revision = await self._load_profile(
                    caster_tg_id, season_id, now, language=language)
                core.ensure_can_throw(caster, now)
                core.check_stock(caster, 1, now, self.config)

                boycotted = await self._boycott_ids()
                states = await self.store.list_season_profiles_with_revision(season_id)
                by_id = {profile.tg_id: (profile, revision)
                         for profile, revision in states}
                by_id[caster_tg_id] = (caster, caster_revision)
                # Бойкотированные не участвуют в «рандоме» ни целью, ни жертвой.
                candidates = [profile for profile, _ in by_id.values()
                              if profile.tg_id not in boycotted]
                chosen = core.select_random_target(caster, candidates, now, rng,
                                                   relation=relation)
                if chosen is None:
                    raise NoTargetsAvailable('нет подходящих целей')
                target, target_revision = by_id[chosen.tg_id]
                if target.tg_id != caster_tg_id:
                    core.warm_profile(target, now, self.config)
                participant_revisions: dict[int, int | None] = {}
                participants = await self._load_participants(
                    self._exclude_boycotted(chat_participant_ids, boycotted),
                    season_id, now, caster, target,
                    revisions=participant_revisions)

                snapshots = {p.tg_id: p.copy() for p in participants}
                snapshots[caster.tg_id] = caster.copy()
                snapshots[target.tg_id] = target.copy()

                resolution = core.run_single(
                    caster, target, now, rng, config=self.config,
                    chat_participants=participants,
                    register_cooldown=False)
                outcomes = _single_outcomes(resolution)
                core.spend_stock(caster, 1, now, self.config)

                # Достижения: выдать до CAS-записи (см. `_unlock_profiles`).
                ach_profiles: dict[int, Profile] = {
                    int(caster.tg_id): caster,
                    int(target.tg_id): target,
                }
                if resolution.dodge_target_id is not None:
                    dodge_victim = next(
                        (p for p in participants
                         if p.tg_id == resolution.dodge_target_id), None)
                    if dodge_victim is not None:
                        ach_profiles[int(dodge_victim.tg_id)] = dodge_victim
                unlocked = self._unlock_profiles(ach_profiles.values(), now)

                written: list[tuple[Profile, int | None, int]] = []
                if await self._write_checked(caster, caster_revision, now, written,
                                             snapshots[caster.tg_id]) is None:
                    await self._sleep_retry(attempt)
                    continue
                if await self._write_checked(target, target_revision, now, written,
                                             snapshots[target.tg_id]) is None:
                    await self._compensate(written)
                    await self._sleep_retry(attempt)
                    continue
                if resolution.dodge_target_id is not None:
                    victim = next((p for p in participants
                                   if p.tg_id == resolution.dodge_target_id), None)
                    if victim is None or await self._write_checked(
                            victim, participant_revisions.get(victim.tg_id), now,
                            written, snapshots[victim.tg_id]) is None:
                        await self._compensate(written)
                        await self._sleep_retry(attempt)
                        continue

            report = self._build_report(kind='single', resolution=resolution,
                                        outcomes=outcomes, caster=caster,
                                        target=target, count=1, now=now)
            report.unlocked = list(unlocked.get(int(caster.tg_id), []))
            await self._bookkeeping_safe(
                self._after_throw(caster, target, resolution, outcomes, report,
                                  now, season_id=season_id, chat_id=chat_id,
                                  kind='single', salvo_size=1))
            return report
        raise RaceExhausted('random_race')

    async def throw_mass_chat(self, caster_tg_id: int, count: int, *, chat_id: int,
                              participant_ids: Sequence[int],
                              now: float | None = None, relation: str | None = None,
                              command_key: str | None = None, language: str = 'ru'
                              ) -> CommandReport:
        """Массовый бросок «/снежок в чат N» (§8, §13 п.17).

        Инициатор в выборку не входит; цели в кулдауне у бросающего заменяются
        другими подходящими; замороженные допускаются. Требуется
        боезапас на всё запрошенное N (иначе отмена целиком), а списывается по
        решению владельца 2026-12-15 только за реальные цели (если подходящих
        меньше N). Энергия начисляется обычно, кулдаун не регистрируется.
        """
        moment = self.now() if now is None else float(now)
        season_id = await self._ensure_season(moment)
        if count < 1 or count > self.config.chat_max:
            raise InvalidCommand('bad_mass_count',
                                 f'целей должно быть 1..{int(self.config.chat_max)}')
        await self._ensure_caster_not_boycotted(
            caster_tg_id, await self._boycott_ids())
        repeated = await self._begin_command(command_key, moment,
                                             caster_tg_id=caster_tg_id)
        if repeated is not None:
            return repeated
        try:
            report = await self._mass_with_retries(
                caster_tg_id, count, moment, season_id=season_id, chat_id=chat_id,
                participant_ids=participant_ids, relation=relation,
                language=language)
        except BaseException:
            if command_key:
                await self.store.release_command(command_key)
            raise
        if command_key:
            await self.store.complete_command(command_key, report.to_dict())
        return report

    async def _mass_with_retries(self, caster_tg_id: int, count: int, now: float, *,
                                 season_id: int, chat_id: int,
                                 participant_ids: Sequence[int],
                                 relation: str | None, language: str) -> CommandReport:
        for attempt in range(MAX_CAS_ATTEMPTS):
            rng = self._rng_factory()
            async with self._lock_for(caster_tg_id, season_id):
                caster, caster_revision = await self._load_profile(
                    caster_tg_id, season_id, now, language=language)
                core.ensure_can_throw(caster, now)
                core.check_stock(caster, count, now, self.config)

                # Бойкотированные исключены из выборки «в чат» целиком.
                participant_ids = self._exclude_boycotted(
                    participant_ids, await self._boycott_ids())
                states = await self.store.get_profiles_with_revision(participant_ids,
                                                                       season_id)
                revisions = {profile.tg_id: revision for profile, revision in states}
                pool = []
                participants: list[Profile] = []
                for profile, _ in states:
                    core.warm_profile(profile, now, self.config)
                    participants.append(profile)
                    pool.append(profile)
                # Участники, которых бот видел в истории беседы, но у кого ещё
                # нет профиля сезона: свежий профиль (протокол §4 «первый бросок
                # создаёт профиль цели»), записывается только если выбран целью.
                known_ids = set(revisions)
                for raw_id in participant_ids or ():
                    try:
                        uid = int(raw_id)
                    except (TypeError, ValueError):
                        continue
                    if uid <= 0 or uid == int(caster_tg_id) or uid in known_ids:
                        continue
                    known_ids.add(uid)
                    fresh = core.new_profile(uid, season_id, now, self.config)
                    revisions[uid] = None
                    participants.append(fresh)
                    pool.append(fresh)
                if not any(profile.tg_id == caster_tg_id for profile in participants):
                    participants.append(caster)
                targets = core.select_mass_chat_targets(
                    caster, pool, count, now, rng, self.config, relation=relation)
                if not targets:
                    raise NoTargetsAvailable('в беседе нет подходящих целей')

                snapshots = {p.tg_id: p.copy() for p in pool}
                snapshots[caster.tg_id] = caster.copy()

                resolutions: list[tuple[Profile, core.ThrowResolution]] = []
                for target in targets:
                    resolution = core.run_single(
                        caster, target, now, rng, config=self.config,
                        chat_participants=participants,
                        register_cooldown=False)
                    resolutions.append((target, resolution))
                spent = len(resolutions)
                core.check_stock(caster, spent, now, self.config)
                core.spend_stock(caster, spent, now, self.config)

                # Достижения: выдать до CAS-записи (см. `_unlock_profiles`).
                # Имя другое, чем `touched` ниже — там набор tg_id для журнала.
                ach_profiles: dict[int, Profile] = {int(caster.tg_id): caster}
                for ach_target, ach_resolution in resolutions:
                    ach_profiles[int(ach_target.tg_id)] = ach_target
                    if ach_resolution.dodge_target_id is not None:
                        dodge_victim = next(
                            (p for p in participants
                             if p.tg_id == ach_resolution.dodge_target_id), None)
                        if dodge_victim is not None:
                            ach_profiles[int(dodge_victim.tg_id)] = dodge_victim
                unlocked = self._unlock_profiles(ach_profiles.values(), now)

                written: list[tuple[Profile, int | None, int]] = []
                if await self._write_checked(caster, caster_revision, now, written,
                                             snapshots[caster.tg_id]) is None:
                    await self._sleep_retry(attempt)
                    continue
                conflict = False
                target_ids = {int(target.tg_id) for target, _ in resolutions}
                for target, _ in resolutions:
                    if await self._write_checked(
                            target, revisions[target.tg_id], now, written,
                            snapshots[target.tg_id]) is None:
                        conflict = True
                        break
                # Случайная цель уворота, не входящая в число целей броска:
                # её заморозка/награда тоже должна сохраниться (CAS-запись).
                if not conflict:
                    for victim_id in dict.fromkeys(
                            resolution.dodge_target_id
                            for _, resolution in resolutions
                            if resolution.dodge_target_id is not None
                            and int(resolution.dodge_target_id) not in target_ids):
                        victim = next((p for p in participants
                                       if p.tg_id == victim_id), None)
                        if victim is None or await self._write_checked(
                                victim, revisions.get(victim.tg_id), now,
                                written, snapshots[victim.tg_id]) is None:
                            conflict = True
                            break
                if conflict:
                    await self._compensate(written)
                    await self._sleep_retry(attempt)
                    continue

            events: list[dict[str, Any]] = []
            per_target: list[dict[str, Any]] = []
            touched = {caster.tg_id}
            for target, resolution in resolutions:
                outcomes = _single_outcomes(resolution)
                per_target.append({
                    'target_tg_id': int(target.tg_id),
                    'energy_granted': resolution.energy.total,
                    'outcome': resolution.outcome.value,
                    'applied': (bool(resolution.target.applied)
                                if resolution.target else False),
                    'dodge_target_tg_id': resolution.dodge_target_id,
                    'dodge_outcome': (resolution.dodge_target.outcome.value
                                      if resolution.dodge_target else None),
                    'dodge_applied': (bool(resolution.dodge_target.applied)
                                      if resolution.dodge_target is not None else True),
                    'dodge_effect_id': (resolution.dodge_target.effect_id
                                        if resolution.dodge_target else None),
                    'counter_outcome': (resolution.counter_outcome.value
                                        if resolution.counter_outcome else None),
                    'counter_applied': (bool(resolution.counter.applied)
                                        if resolution.counter is not None else True),
                    'counter_effect_id': (resolution.counter.effect_id
                                          if resolution.counter else None),
                    'effect_id': (resolution.target.effect_id
                                  if resolution.target else None),
                    'freeze_seconds': self._freeze_remaining(resolution.target, now),
                    'dodge_freeze_seconds': self._freeze_remaining(resolution.dodge_target, now),
                    'counter_freeze_seconds': self._freeze_remaining(resolution.counter, now),
                    'xp_caster': int(resolution.xp.caster),
                    'xp_target': int(resolution.xp.target),
                    'xp_others': {str(k): int(v)
                                  for k, v in resolution.xp.others.items()},
                    'combo_effect_ids': self._combo_ids(resolution),
                })
                events.append(self._event_for(
                    season_id=season_id, chat_id=chat_id, caster_tg_id=caster.tg_id,
                    target_tg_id=target.tg_id, kind='mass_chat', salvo_size=1,
                    outcomes=outcomes,
                    effect=(resolution.target.effect_id if resolution.target else None),
                    energy_granted=resolution.energy.total,
                    energy_reason=(resolution.energy.reasons[0]
                                   if resolution.energy.reasons else None), now=now))
                touched.add(target.tg_id)
                if resolution.dodge_target_id is not None:
                    sub = resolution.dodge_target
                    sub_outcome = sub.outcome.value if sub else Outcome.MISS.value
                    events.append(self._event_for(
                        season_id=season_id, chat_id=chat_id,
                        caster_tg_id=caster.tg_id,
                        target_tg_id=resolution.dodge_target_id, kind='mass_chat',
                        salvo_size=1, outcomes=[sub_outcome],
                        effect=(sub.effect_id if sub else None),
                        energy_granted=0, energy_reason=None, now=now))
                    touched.add(resolution.dodge_target_id)
            await self._bookkeeping_safe(self._write_mass_bookkeeping(
                events, touched, chat_id=chat_id, season_id=season_id, now=now))

            total_caster_xp = sum(resolution.xp.caster
                                  for _, resolution in resolutions)
            return CommandReport(
                kind='mass_chat',
                outcome=(resolutions[0][1].outcome.value if resolutions
                         else Outcome.MISS.value),
                outcomes=[item['outcome'] for item in per_target],
                salvo_size=len(resolutions), target_tg_id=None,
                energy_granted=sum(r.energy.total for _, r in resolutions),
                xp_caster=total_caster_xp, xp_target=0,
                stock_left=int(caster.stock), per_target=per_target,
                unlocked=list(unlocked.get(int(caster.tg_id), [])))
        raise RaceExhausted('mass_chat_race')

    # ------------------------------------------------------------------
    # Сезонная смена (§3): очистка прошлых сезонов
    # ------------------------------------------------------------------

    async def purge_old_seasons(self, *, now: float | None = None) -> dict[str, int]:
        """Удалить состояние сезонов старше текущего (архива нет, §3)."""
        moment = self.now() if now is None else float(now)
        season_id = core.season_id_for(moment)
        if season_id is None:
            # В межсезонье текущий сезон — ближайший будущий: чистим всё старше.
            dt = datetime.fromtimestamp(moment, tz=timezone.utc)
            season_id = dt.year if dt.month >= 5 else dt.year - 1
        result = await self.store.purge_seasons_before(season_id)
        if core.season_id_for(moment) is not None:
            self._purged_season = int(season_id)
        return result
