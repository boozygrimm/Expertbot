"""«Снежки» — тесты серверного доменного сервиса (Этап C) на mongomock-motor.

Проверяют: идемпотентность ключей, атомарность/CAS-гонки, журнал, участие
в чате, кулдаун, запас, лепку, массовый бросок, «рандом», сезонную очистку.
"""
from __future__ import annotations

import asyncio
import unittest
from datetime import datetime, timezone
from unittest.mock import AsyncMock, patch

try:
    from mongomock_motor import AsyncMongoMockClient
except ImportError:  # pragma: no cover
    AsyncMongoMockClient = None

import snowball
from snowball import core, models
from snowball.service import (
    CommandReport,
    RaceExhausted,
    SnowballService,
    app_key,
    tg_update_key,
)
from snowball.store import SnowballStore

# Ключи идемпотентности живут по TTL 24 ч, а mongomock эмулирует TTL по реальным
# часам: для тестов сервиса время сезона — «сейчас» (середина окна 1 окт–1 мая,
# если тест запущен в сезоне; иначе — фиксированная середина сезона 2026).
def _test_now() -> float:
    moment = datetime.now(timezone.utc).timestamp()
    if snowball.season_id_for(moment) is not None:
        return float(int(moment))
    return datetime(2026, 12, 1, 12, 0, 0, tzinfo=timezone.utc).timestamp()


NOW = _test_now()
CHAT = -1001


class FixedRandom:
    """RNG, который всегда возвращает «Замёрз» и первый эффект реестра."""

    def random(self):
        return 0.0

    def choice(self, seq):
        return seq[0]

    def sample(self, seq, k):
        return list(seq)[:k]


class FirstRandom(FixedRandom):
    """RNG: исход из очереди значений, затем первый эффект."""

    def __init__(self, values):
        self.values = list(values)

    def random(self):
        return self.values.pop(0) if self.values else 0.0


@unittest.skipIf(AsyncMongoMockClient is None, 'нужен mongomock-motor для тестов хранилища')
class ServiceTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.db = AsyncMongoMockClient().test
        self.store = SnowballStore(self.db)
        await self.store.ensure_indexes()
        self.now = NOW
        self.service = SnowballService(
            self.store, clock=lambda: self.now, rng_factory=FixedRandom)
        self.season_id = snowball.season_id_for(NOW)

    async def seed_profile(self, tg_id, *, stock=3, xp=0, frozen_until=None):
        profile = core.new_profile(tg_id, self.season_id, self.now)
        profile.stock = stock
        profile.seasonal_xp = xp
        profile.frozen_until = frozen_until
        await self.store.insert_profile(profile)
        return profile

    # ---- состояние ------------------------------------------------------

    async def test_fortress_overview_privacy_and_no_writes(self):
        profile = await self.seed_profile(11, stock=2, xp=42, frozen_until=NOW + 30)
        profile.energy = 99
        profile.effect = {'id': 'sneeze', 'since': NOW, 'until': NOW + 300}
        await self.store.save_profile(profile)
        before = await self.db.snowball_profiles.find_one({'tg_id': 11})
        result = await self.service.fortress_overview(12, 11, now=NOW)
        self.assertEqual(result['status'], 'ok')
        self.assertEqual(result['seasonal_xp'], 42)
        self.assertEqual(result['freeze_seconds'], 30)
        self.assertEqual(result['effect_title'], 'Чихает')
        self.assertEqual(result['effect_seconds'], 300)
        self.assertEqual(len(result['branches']), 7)
        for key in ('stock', 'capacity', 'energy', 'journal'):
            self.assertNotIn(key, result)
        self.assertEqual(before, await self.db.snowball_profiles.find_one({'tg_id': 11}))
        profile.fortress_visible = False
        await self.store.save_profile(profile)
        self.assertEqual(await self.service.fortress_overview(12, 11, now=NOW), {'status': 'hidden'})
        own = await self.service.fortress_overview(11, 11, now=NOW)
        self.assertEqual(own['stock'], 2)
        self.assertEqual(own['energy'], 99)
        self.assertEqual(await self.service.fortress_overview(11, 999, now=NOW), {'status': 'not_found'})
        self.assertIsNone(await self.store.get_profile(999, self.season_id))
        with self.assertRaises(models.SeasonClosed):
            await self.service.fortress_overview(11, 11, now=snowball.season_bounds(self.season_id)[1] + 1)

    async def test_get_state_creates_profile_and_warms_production(self):
        state = await self.service.get_state(11, now=NOW, username='u',
                                             display_name='U')
        self.assertTrue(state['season_active'])
        self.assertEqual(state['season_id'], self.season_id)
        self.assertEqual(state['stock'], 3)
        self.assertEqual(state['capacity'], 5)
        self.assertEqual(state['display_name'], 'U')
        self.assertEqual(state['username'], 'u')
        # Через 2 часа — 5/5 (производство +2 и упирается в вместимость).
        later = await self.service.get_state(11, now=NOW + 7200)
        self.assertEqual(later['stock'], 5)
        self.assertEqual(later['seconds_to_next_snowball'], 0.0)

    async def test_get_state_off_season_returns_language(self):
        profile = core.new_profile(11, self.season_id, NOW, language='en')
        await self.store.insert_profile(profile)
        state = await self.service.get_state(11, now=snowball.season_bounds(self.season_id)[1])
        self.assertFalse(state['season_active'])
        self.assertEqual(state['language'], 'en')
        self.assertIsNone(state['season_id'])

    async def test_new_season_keeps_language_only(self):
        old = core.new_profile(11, 2024, NOW - 400 * 86400, language='en')
        old.stock = 5
        old.energy = 9
        old.seasonal_xp = 100
        await self.store.insert_profile(old)
        state = await self.service.get_state(11, now=NOW)
        self.assertEqual(state['language'], 'en')
        self.assertEqual(state['stock'], 3)
        self.assertEqual(state['energy'], 0)
        self.assertEqual(state['seasonal_xp'], 0)
        self.assertEqual(state['season_id'], self.season_id)

    async def test_state_view_exposes_season_clock_and_timer_target(self):
        state = await self.service.get_state(11, now=NOW)
        self.assertEqual(state['server_now'], NOW)
        start, end = snowball.season_bounds(self.season_id)
        self.assertEqual(state['season_start'], start)
        self.assertEqual(state['season_end'], end)
        self.assertEqual(state['next_season_start'],
                         datetime(self.season_id + 1, 10, 1, tzinfo=timezone.utc).timestamp())
        self.assertAlmostEqual(state['next_snowball_at'], NOW + 3600, places=3)
        self.assertAlmostEqual(state['seconds_to_next_snowball'], 3600, places=3)
        # У полного склада ждать нечего: цели таймера нет.
        await self.service.get_state(11, now=NOW + 7200)
        full = await self.service.get_state(11, now=NOW + 7200)
        self.assertEqual(full['stock'], 5)
        self.assertIsNone(full['next_snowball_at'])
        self.assertEqual(full['seconds_to_next_snowball'], 0.0)

    async def test_state_view_off_season_has_next_season_start(self):
        moment = snowball.season_bounds(self.season_id)[1] + 60
        state = await self.service.get_state(11, now=moment)
        self.assertFalse(state['season_active'])
        self.assertEqual(state['server_now'], moment)
        self.assertEqual(state['next_season_start'],
                         datetime(self.season_id + 1, 10, 1, tzinfo=timezone.utc).timestamp())

    async def test_state_view_effect_title_follows_profile_language(self):
        profile = await self.seed_profile(11)
        profile.effect = {'id': 'sneeze', 'since': NOW, 'until': NOW + 6 * 3600}
        await self.store.save_profile(profile)
        ru = await self.service.get_state(11, now=NOW)
        self.assertEqual(ru['effect']['id'], 'sneeze')
        self.assertEqual(ru['effect_title'], 'Чихает')
        await self.service.set_language(11, 'en', now=NOW)
        en = await self.service.get_state(11, now=NOW)
        self.assertEqual(en['effect_title'], 'Sneezing')

    async def test_state_view_exposes_effect_stack_fresh_first(self):
        profile = await self.seed_profile(11)
        profile.effects = [
            {'id': 'sneeze', 'since': NOW - 100, 'until': NOW + 3600},
            {'id': 'shiver', 'since': NOW - 50, 'until': NOW + 6 * 3600},
        ]
        await self.store.save_profile(profile)
        state = await self.service.get_state(11, now=NOW)
        self.assertEqual([entry['id'] for entry in state['effects']],
                         ['shiver', 'sneeze'])  # свежий первым
        self.assertEqual(state['effect']['id'], 'shiver')
        self.assertEqual(state['effect_title'], 'Дрожь')

    # ---- язык Mini App и последняя беседа (Этап E) ---------------------

    async def test_set_language_persists_in_active_season(self):
        state = await self.service.set_language(11, 'en', now=NOW,
                                                username='snow', display_name='Snow')
        self.assertTrue(state['season_active'])
        self.assertEqual(state['language'], 'en')
        self.assertEqual(state['username'], 'snow')
        self.assertEqual((await self.store.get_profile(11, self.season_id)).language, 'en')
        # Повторный вызов не плодит профили и не сбрасывает запас.
        again = await self.service.set_language(11, 'ru', now=NOW + 5)
        self.assertEqual(again['language'], 'ru')
        self.assertEqual(again['stock'], 3)
        self.assertEqual(len(await self.store.list_season_profiles(self.season_id)), 1)

    async def test_failed_language_preference_write_keeps_previous_visible_choice(self):
        # Отказ между двумя документами не должен выдавать выбор как сохранённый.
        await self.service.get_state(11, now=NOW, language='ru')
        with patch.object(self.store, 'save_language_preference',
                          AsyncMock(side_effect=RuntimeError('db unavailable'))):
            with self.assertRaises(RuntimeError):
                await self.service.set_language(11, 'en', now=NOW)
        self.assertEqual(await self.store.get_language(11), 'ru')
        self.assertEqual((await self.service.get_state(11, now=NOW))['language'], 'ru')
        self.assertEqual((await self.service.set_language(11, 'en', now=NOW))['language'], 'en')
        self.assertEqual((await self.service.get_state(11, now=NOW))['language'], 'en')

    async def test_failed_first_language_write_does_not_advertise_unconfirmed_choice(self):
        with patch.object(self.store, 'save_language_preference',
                          AsyncMock(side_effect=RuntimeError('db unavailable'))):
            with self.assertRaises(RuntimeError):
                await self.service.set_language(12, 'en', now=NOW)
        self.assertEqual(await self.store.get_language(12), 'ru')
        self.assertEqual((await self.service.get_state(12, now=NOW))['language'], 'ru')

    async def test_failed_offseason_language_write_keeps_previous_choice(self):
        await self.service.get_state(11, now=NOW, language='ru')
        moment = snowball.season_bounds(self.season_id)[1] + 60
        with patch.object(self.store, 'save_language_preference',
                          AsyncMock(side_effect=RuntimeError('db unavailable'))):
            with self.assertRaises(RuntimeError):
                await self.service.set_language(11, 'en', now=moment)
        self.assertEqual((await self.service.get_state(11, now=moment))['language'], 'ru')
        self.assertEqual((await self.service.get_state(11, now=NOW))['language'], 'ru')

    async def test_set_language_rejects_unknown_language(self):
        with self.assertRaises(models.InvalidCommand) as ctx:
            await self.service.set_language(11, 'de', now=NOW)
        self.assertEqual(ctx.exception.code, 'bad_language')
        self.assertIsNone(await self.store.get_language(11))

    async def test_set_language_off_season_updates_last_profile(self):
        old = core.new_profile(11, 2024, NOW - 400 * 86400, language='ru')
        await self.store.insert_profile(old)
        moment = snowball.season_bounds(self.season_id)[1] + 60
        state = await self.service.set_language(11, 'en', now=moment)
        self.assertFalse(state['season_active'])
        self.assertEqual(state['language'], 'en')
        self.assertEqual((await self.store.get_profile(11, 2024)).language, 'en')
        self.assertIsNone(await self.store.get_profile(11, self.season_id))

    async def test_set_language_off_season_without_profiles_is_saved(self):
        moment = snowball.season_bounds(self.season_id)[1] + 60
        state = await self.service.set_language(42, 'en', now=moment)
        self.assertEqual(state['language'], 'en')
        self.assertEqual(await self.store.get_language(42), 'en')
        state = await self.service.get_state(42, now=moment, language='ru')
        self.assertEqual(state['language'], 'en')
        state = await self.service.get_state(42, now=NOW, language='ru')
        self.assertEqual(state['language'], 'en')

    async def test_latest_chat_id_and_top_use_last_participation(self):
        self.assertIsNone(await self.service.latest_chat_id(11, now=NOW))
        empty = await self.service.latest_chat_top(11, now=NOW)
        self.assertEqual(empty, {'chat_id': None, 'entries': []})
        await self.store.touch_participant(11, -1001, self.season_id, NOW)
        await self.store.touch_participant(5, -1001, self.season_id, NOW)
        await self.store.touch_participant(11, -2002, self.season_id, NOW + 60)
        await self.store.touch_participant(5, -2002, self.season_id, NOW + 61)
        await self.service.get_state(5, now=NOW + 61)  # профиль второго участника
        await self.service.get_state(11, now=NOW + 60)
        self.assertEqual(await self.service.latest_chat_id(11, now=NOW + 61), -2002)
        top = await self.service.latest_chat_top(11, now=NOW + 61, limit=5)
        self.assertEqual(top['chat_id'], -2002)
        # Поровну XP — порядок по tg_id; оба участника последней беседы.
        self.assertEqual([entry['tg_id'] for entry in top['entries']], [5, 11])
        # В межсезонье локального топа нет.
        moment = snowball.season_bounds(self.season_id)[1] + 60
        self.assertIsNone(await self.service.latest_chat_id(11, now=moment))
        self.assertEqual(await self.service.latest_chat_top(11, now=moment),
                         {'chat_id': None, 'entries': []})

    # ---- ручная лепка ---------------------------------------------------

    async def test_manual_craft_start_and_collect(self):
        await self.seed_profile(11)
        started = await self.service.start_manual_craft(11, now=NOW)
        self.assertIsNotNone(started['manual_craft'])
        self.assertEqual(started['manual_craft']['ends_at'], NOW + 15 * 60)
        with self.assertRaises(models.InvalidCommand):
            await self.service.start_manual_craft(11, now=NOW + 60)
        collected = await self.service.collect_manual_craft(11, now=NOW + 15 * 60)
        self.assertEqual(collected['stock'], 4)
        self.assertIsNone(collected['manual_craft'])
        # Догон лепки записан в профиль (а не только показан в ответе).
        stored = await self.store.get_profile(11, self.season_id)
        self.assertEqual(stored.stock, 4)
        self.assertIsNone(stored.manual_craft)
        # Лепка всё ещё разрешена (склад не полон) — можно начать новую.
        again = await self.service.start_manual_craft(11, now=NOW + 15 * 60)
        self.assertIsNotNone(again['manual_craft'])

    async def test_manual_craft_forbidden_when_full(self):
        await self.seed_profile(11, stock=5)
        with self.assertRaises(models.InvalidCommand) as ctx:
            await self.service.start_manual_craft(11, now=NOW)
        self.assertEqual(ctx.exception.code, 'warehouse_full')

    # ---- прицельный бросок ---------------------------------------------

    async def test_throw_by_full_stack_carries_combo_for_report(self):
        await self.seed_profile(1)
        target = await self.seed_profile(2)
        target.effects = [
            {'id': 'shiver', 'since': NOW - 100, 'until': NOW + 6 * 3600},
            {'id': 'frost', 'since': NOW - 50, 'until': NOW + 6 * 3600},
        ]
        await self.store.save_profile(target)
        report = await self.service.throw(1, 2, now=NOW, chat_id=CHAT,
                                          chat_participant_ids=[1, 2],
                                          command_key='tg_update:combo1')
        # Третий эффект добрал стак — отчёт несёт id для реплики комбо.
        self.assertEqual(report.combo_effect_ids, ['shiver', 'frost', 'sneeze'])
        caster = await self.store.get_profile(1, self.season_id)
        self.assertEqual(caster.stat('stacks_3'), 1)
        # Кэш идемпотентности переживает новое поле.
        restored = CommandReport.from_dict(report.to_dict())
        self.assertEqual(restored.combo_effect_ids, ['shiver', 'frost', 'sneeze'])

    async def test_throw_freeze_persists_profile_journal_participation(self):
        await self.seed_profile(1)
        await self.seed_profile(2)
        report = await self.service.throw(1, 2, now=NOW, chat_id=CHAT,
                                          chat_participant_ids=[1, 2],
                                          command_key='tg_update:1')
        self.assertEqual(report.kind, 'single')
        self.assertEqual(report.outcome, 'freeze')
        self.assertEqual(report.effect_id, 'sneeze')
        self.assertEqual(report.energy_granted, 2)
        self.assertEqual((report.xp_caster, report.xp_target), (10, 5))
        self.assertEqual(report.stock_left, 2)
        self.assertTrue(report.cooldown_registered)

        caster = await self.store.get_profile(1, self.season_id)
        target = await self.store.get_profile(2, self.season_id)
        self.assertEqual(caster.stock, 2)
        self.assertEqual(caster.energy, 2)
        self.assertEqual(caster.seasonal_xp, 10)
        self.assertEqual(caster.cooldowns, {2: NOW})
        self.assertEqual(caster.seen_effects, ['sneeze'])
        self.assertEqual(target.frozen_until, NOW + 30)
        self.assertEqual(target.effect['id'], 'sneeze')
        self.assertEqual(target.seasonal_xp, 5)

        journal = await self.store.list_journal(self.season_id)
        self.assertEqual(len(journal), 1)
        event = journal[0]
        self.assertEqual(event['kind'], 'single')
        self.assertEqual(event['chat_id'], CHAT)
        self.assertEqual(event['caster_tg_id'], 1)
        self.assertEqual(event['target_tg_id'], 2)
        self.assertEqual(event['outcomes'], ['freeze'])
        self.assertEqual(event['strongest_outcome'], 'freeze')
        self.assertEqual(event['effect'], 'sneeze')
        self.assertEqual(event['energy_granted'], 2)
        self.assertEqual(event['energy_reason'], 'target_unfrozen_freeze')

        ids = await self.store.participant_ids(CHAT, self.season_id)
        self.assertEqual(sorted(ids), [1, 2])

    async def test_throw_creates_target_profile_in_group(self):
        await self.seed_profile(1)
        report = await self.service.throw(1, 42, now=NOW, chat_id=CHAT,
                                          chat_participant_ids=[1, 42])
        self.assertEqual(report.outcome, 'freeze')
        target = await self.store.get_profile(42, self.season_id)
        self.assertIsNotNone(target)
        self.assertEqual(target.frozen_until, NOW + 30)

    async def test_throw_in_dm_rejects_unknown_target(self):
        await self.seed_profile(1)
        with self.assertRaises(models.InvalidCommand) as ctx:
            await self.service.throw(1, 777, now=NOW, chat_id=None)
        self.assertEqual(ctx.exception.code, 'unknown_target')
        caster = await self.store.get_profile(1, self.season_id)
        self.assertEqual(caster.stock, 3)

    async def test_throw_in_dm_allows_known_target_via_participation(self):
        await self.seed_profile(1)
        await self.store.touch_participant(777, CHAT, self.season_id, NOW - 100)
        report = await self.service.throw(1, 777, now=NOW, chat_id=None)
        self.assertEqual(report.outcome, 'freeze')
        self.assertIsNotNone(await self.store.get_profile(777, self.season_id))

    async def test_throw_self_rejected(self):
        await self.seed_profile(1)
        with self.assertRaises(models.InvalidCommand) as ctx:
            await self.service.throw(1, 1, now=NOW, chat_id=CHAT)
        self.assertEqual(ctx.exception.code, 'self_throw')

    async def test_throw_frozen_caster_rejected(self):
        await self.seed_profile(1, frozen_until=NOW + 30)
        await self.seed_profile(2)
        with self.assertRaises(models.InvalidCommand) as ctx:
            await self.service.throw(1, 2, now=NOW)
        self.assertEqual(ctx.exception.code, 'frozen')

    async def test_throw_cooldown_blocks_until_12h(self):
        await self.seed_profile(1)
        await self.seed_profile(2)
        await self.service.throw(1, 2, now=NOW)
        with self.assertRaises(models.CooldownActive):
            await self.service.throw(1, 2, now=NOW + 3600)
        # 12 ч спустя — снова можно (профиль 1 уже не заморожен, кулдаун истёк).
        later = NOW + 12 * 3600
        report = await self.service.throw(1, 2, now=later)
        self.assertEqual(report.outcome, 'freeze')

    async def test_throw_without_stock_rejected_and_profile_untouched(self):
        await self.seed_profile(1, stock=0)
        await self.seed_profile(2)
        with self.assertRaises(models.InsufficientStock):
            await self.service.throw(1, 2, now=NOW)
        caster = await self.store.get_profile(1, self.season_id)
        self.assertEqual(caster.stock, 0)
        self.assertEqual(caster.seasonal_xp, 0)
        self.assertEqual(await self.store.list_journal(self.season_id), [])

    async def test_throw_miss_registers_no_cooldown_no_xp(self):
        await self.seed_profile(1)
        await self.seed_profile(2)
        service = SnowballService(self.store, clock=lambda: self.now,
                                  rng_factory=lambda: FirstRandom([0.7]))
        report = await service.throw(1, 2, now=NOW, chat_id=CHAT,
                                     chat_participant_ids=[1, 2])
        self.assertEqual(report.outcome, 'miss')
        self.assertFalse(report.cooldown_registered)
        self.assertEqual(report.energy_granted, 0)
        caster = await self.store.get_profile(1, self.season_id)
        self.assertEqual(caster.cooldowns, {})
        self.assertEqual(caster.seasonal_xp, 0)
        self.assertEqual(caster.stock, 2)  # снежок всё равно потрачен
        journal = await self.store.list_journal(self.season_id)
        self.assertEqual(journal[0]['outcomes'], ['miss'])
        self.assertEqual(journal[0]['energy_granted'], 0)

    async def test_throw_dodge_writes_second_journal_event_and_participation(self):
        await self.seed_profile(1)
        await self.seed_profile(2)

        class DodgeThenFreeze:
            def __init__(self):
                self.values = [0.92, 0.0, 0.0]

            def random(self):
                return self.values.pop(0)

            def choice(self, seq):
                return seq[0]  # третий участник по порядку tg_id (после исключений)

        await self.seed_profile(31)
        service = SnowballService(self.store, clock=lambda: self.now,
                                  rng_factory=DodgeThenFreeze)
        # Участники: 1 (бросающий), 2 (цель), 31 (кандидат в случайные цели).
        report = await service.throw(1, 2, now=NOW, chat_id=CHAT,
                                     chat_participant_ids=[1, 2, 31])
        self.assertEqual(report.outcome, 'dodge')
        self.assertEqual(report.dodge_target_tg_id, 31)
        self.assertEqual(report.counter_outcome, None)
        self.assertEqual(report.energy_granted, 2)
        self.assertEqual(report.xp_caster, 10)
        self.assertEqual(report.xp_target, 5)
        self.assertEqual(report.xp_others, {'31': 5})
        self.assertFalse(report.cooldown_registered)

        victim = await self.store.get_profile(31, self.season_id)
        self.assertEqual(victim.frozen_until, NOW + 30)
        self.assertEqual(victim.seasonal_xp, 5)
        dodge_target = await self.store.get_profile(2, self.season_id)
        self.assertEqual(dodge_target.seasonal_xp, 5)
        self.assertIsNone(dodge_target.frozen_until)
        journal = await self.store.list_journal(self.season_id)
        self.assertEqual(len(journal), 2)
        targets = {event['target_tg_id'] for event in journal}
        self.assertEqual(targets, {2, 31})
        ids = await self.store.participant_ids(CHAT, self.season_id)
        self.assertEqual(sorted(ids), [1, 2, 31])

    async def test_throw_counter_freezes_caster(self):
        await self.seed_profile(1)
        await self.seed_profile(2)
        # Команда: первоначальный исход «контратака» (0.99), затем контр-снежок
        # «Замёрз» (0.0) и эффект (0.0).
        service = SnowballService(self.store, clock=lambda: self.now,
                                  rng_factory=lambda: FirstRandom([0.99, 0.0, 0.0]))
        report = await service.throw(1, 2, now=NOW, chat_id=CHAT,
                                     chat_participant_ids=[1, 2])
        self.assertEqual(report.outcome, 'counter')
        self.assertEqual(report.counter_outcome, 'freeze')
        self.assertEqual(report.xp_caster, 5)
        self.assertEqual(report.xp_target, 10)
        self.assertEqual(report.energy_granted, 2)
        self.assertEqual(report.effect_id, 'sneeze')
        caster = await self.store.get_profile(1, self.season_id)
        target = await self.store.get_profile(2, self.season_id)
        self.assertEqual(caster.frozen_until, NOW + 30)
        self.assertEqual(caster.seasonal_xp, 5)
        self.assertEqual(caster.energy, 0)   # Энергия — контр-атакующему (цели)
        self.assertEqual(target.energy, 2)
        self.assertEqual(target.seasonal_xp, 10)
        self.assertEqual(caster.cooldowns, {})
        diary = await self.store.list_journal(self.season_id)
        self.assertEqual(diary[0]['outcomes'], ['counter', 'freeze'])
        self.assertEqual(diary[0]['strongest_outcome'], 'freeze')

    async def test_throw_salvo_spends_all_and_rewards_once(self):
        await self.seed_profile(1, stock=5)
        await self.seed_profile(2)
        # 2 промаха, затем «Замёрз» и эффект; хвост серии (2 снежка) — впустую.
        service = SnowballService(self.store, clock=lambda: self.now,
                                  rng_factory=lambda: FirstRandom(
                                      [0.7, 0.7, 0.0, 0.0]))
        report = await service.throw(1, 2, now=NOW, count=5, chat_id=CHAT,
                                     chat_participant_ids=[1, 2])
        self.assertEqual(report.kind, 'salvo')
        self.assertEqual(report.outcome, 'freeze')
        self.assertEqual(report.outcomes, ['miss', 'miss', 'freeze', 'miss', 'miss'])
        self.assertEqual(report.salvo_size, 5)
        self.assertEqual(report.stock_left, 0)  # списаны все 5
        self.assertEqual(report.energy_granted, 2)
        caster = await self.store.get_profile(1, self.season_id)
        target = await self.store.get_profile(2, self.season_id)
        self.assertEqual(caster.stock, 0)
        self.assertEqual(caster.energy, 2)
        self.assertEqual(caster.seasonal_xp, 10)
        self.assertEqual(target.seasonal_xp, 5)
        self.assertEqual(caster.cooldowns, {2: NOW})
        event = (await self.store.list_journal(self.season_id))[0]
        self.assertEqual(event['kind'], 'salvo')
        self.assertEqual(event['salvo_size'], 5)
        self.assertEqual(event['outcomes'], ['miss', 'miss', 'freeze', 'miss', 'miss'])

    async def test_salvo_insufficient_stock_cancels_whole_command(self):
        await self.seed_profile(1, stock=3)
        await self.seed_profile(2)
        with self.assertRaises(models.InsufficientStock) as ctx:
            await self.service.throw(1, 2, now=NOW, count=4, chat_id=CHAT)
        self.assertEqual((ctx.exception.stock, ctx.exception.needed), (3, 4))
        caster = await self.store.get_profile(1, self.season_id)
        self.assertEqual(caster.stock, 3)  # без расхода
        self.assertEqual(caster.seasonal_xp, 0)
        self.assertEqual(await self.store.list_journal(self.season_id), [])

    async def test_salvo_all_miss_consumes_stock(self):
        await self.seed_profile(1, stock=5)
        await self.seed_profile(2)
        service = SnowballService(self.store, clock=lambda: self.now,
                                  rng_factory=lambda: FirstRandom(
                                      [0.7, 0.7, 0.7, 0.7, 0.7]))
        report = await service.throw(1, 2, now=NOW, count=5, chat_id=CHAT,
                                     chat_participant_ids=[1, 2])
        self.assertEqual(report.outcome, 'miss')
        self.assertEqual(report.outcomes, ['miss'] * 5)
        self.assertEqual(report.stock_left, 0)
        caster = await self.store.get_profile(1, self.season_id)
        self.assertEqual(caster.cooldowns, {})
        self.assertEqual(caster.seasonal_xp, 0)

    # ---- идемпотентность -----------------------------------------------

    async def test_same_command_key_is_idempotent_and_returns_cached(self):
        await self.seed_profile(1)
        await self.seed_profile(2)
        key = tg_update_key(900)
        first = await self.service.throw(1, 2, now=NOW, chat_id=CHAT,
                                         chat_participant_ids=[1, 2],
                                         command_key=key)
        self.assertFalse(first.replayed)
        second = await self.service.throw(1, 2, now=NOW + 1, chat_id=CHAT,
                                          chat_participant_ids=[1, 2],
                                          command_key=key)
        self.assertTrue(second.replayed)
        self.assertEqual(second.outcome, first.outcome)
        self.assertEqual(second.stock_left, first.stock_left)
        caster = await self.store.get_profile(1, self.season_id)
        self.assertEqual(caster.stock, 2)      # списан один снежок, не два
        self.assertEqual(caster.seasonal_xp, 10)
        self.assertEqual(len(await self.store.list_journal(self.season_id)), 1)

    async def test_failed_command_releases_key(self):
        await self.seed_profile(1, stock=0)
        await self.seed_profile(2)
        key = tg_update_key(901)
        with self.assertRaises(models.InsufficientStock):
            await self.service.throw(1, 2, now=NOW, chat_id=CHAT, command_key=key)
        # Ключ освобождён: после пополнения склада та же команда проходит.
        profile = await self.store.get_profile(1, self.season_id)
        profile.stock = 1
        await self.store.save_profile(profile)
        report = await self.service.throw(1, 2, now=NOW, chat_id=CHAT,
                                          chat_participant_ids=[1, 2],
                                          command_key=key)
        self.assertEqual(report.outcome, 'freeze')

    async def test_journal_failure_does_not_allow_double_reward_on_retry(self):
        """Сбой журнала после записи профилей не освобождает ключ команды."""
        await self.seed_profile(1, stock=3)
        await self.seed_profile(2)
        original_journal = self.store.add_journal_events

        async def broken_journal(events):
            raise RuntimeError('journal down')

        self.store.add_journal_events = broken_journal
        key = tg_update_key(905)
        try:
            report = await self.service.throw(1, 2, now=NOW, chat_id=CHAT,
                                              chat_participant_ids=[1, 2],
                                              command_key=key)
            self.assertEqual(report.outcome, 'freeze')
            replay = await self.service.throw(1, 2, now=NOW, chat_id=CHAT,
                                              chat_participant_ids=[1, 2],
                                              command_key=key)
            self.assertTrue(replay.replayed)
        finally:
            self.store.add_journal_events = original_journal
        caster = await self.store.get_profile(1, self.season_id)
        target = await self.store.get_profile(2, self.season_id)
        self.assertEqual(caster.stock, 2)
        self.assertEqual(caster.seasonal_xp, 10)
        self.assertEqual(target.seasonal_xp, 5)

    async def test_parallel_duplicate_commands_spend_once(self):
        await self.seed_profile(1, stock=1)
        await self.seed_profile(2)
        key = tg_update_key(902)
        results = await asyncio.gather(
            *(self.service.throw(1, 2, now=NOW, chat_id=CHAT,
                                 chat_participant_ids=[1, 2], command_key=key)
              for _ in range(4)),
            return_exceptions=True)
        reports = [item for item in results if isinstance(item, CommandReport)]
        errors = [item for item in results if isinstance(item, Exception)]
        self.assertGreaterEqual(len(reports), 1)
        self.assertTrue(all(isinstance(err, models.InvalidCommand) for err in errors),
                        [type(err).__name__ for err in errors])
        caster = await self.store.get_profile(1, self.season_id)
        self.assertEqual(caster.stock, 0)          # один снежок, не четыре
        self.assertEqual(caster.seasonal_xp, 10)   # двойной награды нет
        self.assertEqual(len(await self.store.list_journal(self.season_id)), 1)

    # ---- гонки без общего ключа ---------------------------------------

    async def test_concurrent_different_targets_never_overspend_stock(self):
        await self.seed_profile(1, stock=1)
        await self.seed_profile(2)
        await self.seed_profile(3)
        results = await asyncio.gather(
            self.service.throw(1, 2, now=NOW, chat_id=CHAT,
                               chat_participant_ids=[1, 2, 3]),
            self.service.throw(1, 3, now=NOW, chat_id=CHAT,
                               chat_participant_ids=[1, 2, 3]),
            return_exceptions=True)
        successes = [r for r in results if isinstance(r, CommandReport)]
        failures = [r for r in results if isinstance(r, Exception)]
        self.assertEqual(len(successes), 1)
        self.assertEqual(len(failures), 1)
        self.assertIsInstance(failures[0], models.InsufficientStock)
        caster = await self.store.get_profile(1, self.season_id)
        self.assertEqual(caster.stock, 0)  # отрицательного запаса нет
        self.assertEqual(caster.seasonal_xp, 10)

    async def test_concurrent_throw_and_manual_craft_do_not_lose_stock(self):
        await self.seed_profile(1, stock=3)
        await self.seed_profile(2)
        # Параллельно: бросок (тратит 1, начисляет +2 при «Замёрз» новом эффекте)
        # и чтение состояния с догоном производства. Итог — не больше вместимости.
        results = await asyncio.gather(
            self.service.throw(1, 2, now=NOW, chat_id=CHAT,
                               chat_participant_ids=[1, 2]),
            self.service.get_state(1, now=NOW),
            return_exceptions=True)
        self.assertTrue(any(isinstance(r, CommandReport) for r in results))
        caster = await self.store.get_profile(1, self.season_id)
        self.assertGreaterEqual(caster.stock, 0)
        self.assertLessEqual(caster.stock, caster.capacity)
        self.assertEqual(caster.seasonal_xp, 10)

    async def test_cas_conflict_is_retried_and_applied_once(self):
        """Проигранная CAS-гонка перечитывает профиль и не теряет награду."""
        await self.seed_profile(1, stock=3)
        await self.seed_profile(2)
        original_replace = self.store.replace_profile_cas
        calls = {'n': 0}
        target_id = 2

        async def racing_replace(profile, expected_revision):
            calls['n'] += 1
            if profile.tg_id == target_id and calls['n'] <= 1:
                # Кто-то другой изменил цель между чтением и записью.
                doc = await self.store.profiles.find_one(
                    {'tg_id': target_id, 'season_id': self.season_id})
                doc['revision'] = int(doc.get('revision', 0)) + 1
                await self.store.profiles.replace_one(
                    {'tg_id': target_id, 'season_id': self.season_id}, doc)
                return None
            return await original_replace(profile, expected_revision)

        self.store.replace_profile_cas = racing_replace
        try:
            report = await self.service.throw(1, 2, now=NOW, chat_id=CHAT,
                                              chat_participant_ids=[1, 2])
        finally:
            self.store.replace_profile_cas = original_replace
        self.assertEqual(report.outcome, 'freeze')
        caster = await self.store.get_profile(1, self.season_id)
        target = await self.store.get_profile(2, self.season_id)
        self.assertEqual(caster.stock, 2)      # списан ровно один снежок
        self.assertEqual(caster.seasonal_xp, 10)
        self.assertEqual(target.seasonal_xp, 5)
        self.assertEqual(target.frozen_until, NOW + 30)
        self.assertEqual(len(await self.store.list_journal(self.season_id)), 1)

    async def test_cas_conflict_on_dodge_victim_is_retried(self):
        """Гонка по профилю случайной цели уворота не теряет заморозку."""
        await self.seed_profile(1, stock=3)
        await self.seed_profile(2)
        await self.seed_profile(31)

        class DodgeThenFreeze:
            def __init__(self):
                self.values = [0.92, 0.0, 0.0]

            def random(self):
                return self.values.pop(0)

            def choice(self, seq):
                return seq[0]

        service = SnowballService(self.store, clock=lambda: self.now,
                                  rng_factory=DodgeThenFreeze)
        original_replace = self.store.replace_profile_cas
        calls = {'victim': 0}

        async def racing_replace(profile, expected_revision):
            if profile.tg_id == 31:
                calls['victim'] += 1
                if calls['victim'] == 1:
                    doc = await self.store.profiles.find_one(
                        {'tg_id': 31, 'season_id': self.season_id})
                    doc['revision'] = int(doc.get('revision', 0)) + 1
                    await self.store.profiles.replace_one(
                        {'tg_id': 31, 'season_id': self.season_id}, doc)
                    return None
            return await original_replace(profile, expected_revision)

        self.store.replace_profile_cas = racing_replace
        try:
            report = await service.throw(1, 2, now=NOW, chat_id=CHAT,
                                         chat_participant_ids=[1, 2, 31])
        finally:
            self.store.replace_profile_cas = original_replace
        self.assertEqual(report.outcome, 'dodge')
        self.assertEqual(report.dodge_target_tg_id, 31)
        victim = await self.store.get_profile(31, self.season_id)
        self.assertEqual(victim.frozen_until, NOW + 30)
        self.assertEqual(victim.seasonal_xp, 5)
        caster = await self.store.get_profile(1, self.season_id)
        self.assertEqual(caster.stock, 2)
        self.assertEqual(caster.seasonal_xp, 10)
        self.assertEqual(caster.seen_effects, ['sneeze'])

    async def test_throw_state_after_parallel_get_state_is_consistent(self):
        """Состояние при CAS-конфликте get_state возвращается свежим, не устаревшим."""
        await self.seed_profile(1, stock=3)
        await self.seed_profile(2)
        state = await self.service.get_state(1, now=NOW + 3600)
        self.assertEqual(state['stock'], 4)
        caster = await self.store.get_profile(1, self.season_id)
        self.assertEqual(caster.stock, 4)
        self.assertEqual(caster.last_production_at, NOW + 3600)

    async def test_cas_retries_exhausted_raises(self):
        await self.seed_profile(1, stock=3)
        await self.seed_profile(2)

        async def always_conflict(profile, expected_revision):
            return None

        self.store.replace_profile_cas = always_conflict
        with self.assertRaises(RaceExhausted):
            await self.service.throw(1, 2, now=NOW, chat_id=CHAT,
                                     chat_participant_ids=[1, 2])
        self.assertEqual(await self.store.list_journal(self.season_id), [])
        # Профили не изменены (команда не дошла до записи).
        caster = await self.store.get_profile(1, self.season_id)
        self.assertEqual(caster.seasonal_xp, 0)

    # ---- «рандом» -------------------------------------------------------

    async def test_throw_random_picks_unfrozen_target_with_energy(self):
        await self.seed_profile(1, stock=3)
        await self.seed_profile(2, frozen_until=NOW + 100)
        await self.seed_profile(3)
        report = await self.service.throw_random(1, now=NOW, chat_id=CHAT,
                                                 chat_participant_ids=[1, 2, 3])
        self.assertEqual(report.target_tg_id, 3)  # 2 заморожен — не выбирается
        self.assertEqual(report.outcome, 'freeze')
        self.assertEqual(report.energy_granted, 2)
        self.assertFalse(report.cooldown_registered)
        caster = await self.store.get_profile(1, self.season_id)
        self.assertEqual(caster.energy, 2)
        self.assertEqual(caster.cooldowns, {})
        self.assertEqual(caster.stock, 2)
        self.assertEqual(caster.seasonal_xp, 10)  # опыт начисляется как обычно
        target = await self.store.get_profile(3, self.season_id)
        self.assertEqual(target.frozen_until, NOW + 30)
        self.assertEqual(target.seasonal_xp, 5)

    async def test_random_and_targeted_reward_effect_per_target(self):
        await self.seed_profile(1, stock=5)
        await self.seed_profile(2)
        await self.seed_profile(3)
        random_hit = await self.service.throw_random(1, now=NOW, chat_id=CHAT,
                                                      chat_participant_ids=[1, 2, 3])
        targeted_hit = await self.service.throw(1, 3, now=NOW + 1, chat_id=CHAT,
                                                 chat_participant_ids=[1, 2, 3])
        self.assertEqual((random_hit.energy_granted, targeted_hit.energy_granted), (2, 2))
        self.assertEqual((await self.store.get_profile(1, self.season_id)).energy, 4)

    async def test_random_effect_bonus_uses_persisted_target_effect(self):
        caster = await self.seed_profile(1, stock=5)
        caster.seen_effects = ['sneeze']  # данные от старой сезонной механики
        await self.store.save_profile(caster)
        target = await self.seed_profile(2)
        target.effect = {'id': 'sneeze', 'since': NOW - 1, 'until': NOW + 60}
        await self.store.save_profile(target)
        first = await self.service.throw_random(1, now=NOW, chat_id=CHAT,
                                                  chat_participant_ids=[1, 2])
        self.assertEqual(first.energy_granted, 1)  # эффект ещё действует
        saved = await self.store.get_profile(2, self.season_id)
        expires = saved.effect['until']  # повторное наложение обновило срок
        second = await self.service.throw_random(1, now=expires, chat_id=CHAT,
                                                   chat_participant_ids=[1, 2])
        self.assertEqual(second.energy_granted, 2)  # на границе срока снова +1
        self.assertEqual((await self.store.get_profile(1, self.season_id)).energy, 3)

    async def test_random_counter_rewards_counterattacker_once(self):
        await self.seed_profile(1)
        await self.seed_profile(2)
        service = SnowballService(self.store, clock=lambda: self.now,
                                  rng_factory=lambda: FirstRandom([0.99, 0.0, 0.0]))
        kwargs = dict(now=NOW, chat_id=CHAT, chat_participant_ids=[1, 2],
                      command_key='random-counter')
        first = await service.throw_random(1, **kwargs)
        replay = await service.throw_random(1, **kwargs)
        self.assertEqual((first.outcome, first.counter_outcome, first.energy_granted),
                         ('counter', 'freeze', 2))
        self.assertEqual(replay.energy_granted, 2)
        self.assertEqual((await self.store.get_profile(1, self.season_id)).energy, 0)
        self.assertEqual((await self.store.get_profile(2, self.season_id)).energy, 2)
        self.assertEqual(len(await self.store.list_journal(self.season_id)), 1)

    async def test_mass_counter_rewards_counterattacker(self):
        await self.seed_profile(1)
        await self.seed_profile(2)
        service = SnowballService(self.store, clock=lambda: self.now,
                                  rng_factory=lambda: FirstRandom([0.99, 0.0, 0.0]))
        kwargs = dict(chat_id=CHAT, participant_ids=[1, 2], now=NOW,
                      command_key='mass-counter')
        report = await service.throw_mass_chat(1, 1, **kwargs)
        replay = await service.throw_mass_chat(1, 1, **kwargs)
        self.assertEqual(replay.per_target[0]['energy_granted'], 2)
        self.assertEqual(report.per_target[0]['energy_granted'], 2)
        self.assertEqual(report.per_target[0]['counter_outcome'], 'freeze')
        self.assertEqual((await self.store.get_profile(1, self.season_id)).energy, 0)
        self.assertEqual((await self.store.get_profile(2, self.season_id)).energy, 2)
        self.assertEqual((await self.store.list_journal(self.season_id))[0]['energy_granted'], 2)

    async def test_throw_random_respects_relation_and_rejects_cooldown_targets(self):
        await self.seed_profile(1, stock=3, xp=100)
        await self.seed_profile(2, xp=50)
        await self.seed_profile(3, xp=150)
        report = await self.service.throw_random(1, now=NOW, relation='more',
                                                 chat_id=CHAT,
                                                 chat_participant_ids=[1, 2, 3])
        self.assertEqual(report.target_tg_id, 3)
        # «меньше» — единственный слабый кандидат 2 (ещё не заморожен).
        less = await self.service.throw_random(1, now=NOW + 1, relation='less',
                                              chat_id=CHAT,
                                              chat_participant_ids=[1, 2, 3])
        self.assertEqual(less.target_tg_id, 2)
        # Теперь оба кандидата заморожены → «рандом» без подходящих целей.
        with self.assertRaises(models.NoTargetsAvailable):
            await self.service.throw_random(1, now=NOW + 2, chat_id=CHAT,
                                            chat_participant_ids=[1, 2, 3])

    async def test_throw_random_without_candidates_raises(self):
        await self.seed_profile(1, stock=3)
        with self.assertRaises(models.NoTargetsAvailable):
            await self.service.throw_random(1, now=NOW, chat_id=CHAT,
                                            chat_participant_ids=[1])

    async def test_throw_random_does_not_register_cooldown_even_on_freeze(self):
        await self.seed_profile(1, stock=3)
        await self.seed_profile(2)
        await self.service.throw_random(1, now=NOW, chat_id=CHAT,
                                        chat_participant_ids=[1, 2])
        # Повторный прицельный бросок в ту же цель не заблокирован кулдауном.
        report = await self.service.throw(1, 2, now=NOW + 1, chat_id=CHAT,
                                          chat_participant_ids=[1, 2])
        self.assertEqual(report.outcome, 'freeze')

    # ---- «в чат N» ------------------------------------------------------

    async def test_mass_chat_targets_and_rewards(self):
        await self.seed_profile(1, stock=5, xp=100)
        await self.seed_profile(2, xp=50)
        await self.seed_profile(3, xp=60, frozen_until=NOW + 100)
        await self.seed_profile(4, xp=70)
        report = await self.service.throw_mass_chat(
            1, 3, chat_id=CHAT, participant_ids=[1, 2, 3, 4], now=NOW)
        self.assertEqual(report.kind, 'mass_chat')
        self.assertEqual(report.salvo_size, 3)
        self.assertEqual(len(report.per_target), 3)
        targets = {item['target_tg_id'] for item in report.per_target}
        self.assertEqual(len(targets), 3)
        self.assertNotIn(1, targets)  # инициатор не входит
        self.assertEqual(report.energy_granted, 4)
        self.assertEqual(report.stock_left, 2)  # списано 3 (по реальным целям)
        caster = await self.store.get_profile(1, self.season_id)
        self.assertEqual(caster.energy, 4)
        self.assertEqual(caster.cooldowns, {})
        # Цель 3 уже заморожена с остатком 100 с > базовых 30 с: слабый/равный
        # эффект не применяется (applied=False) и опыта не даёт (2026-12-16).
        self.assertEqual(caster.seasonal_xp, 100 + 20)
        base_xp = {2: 50, 3: 60, 4: 70}
        self.assertEqual(targets, {2, 3, 4})
        for tg_id in targets:
            profile = await self.store.get_profile(tg_id, self.season_id)
            bonus = 0 if tg_id == 3 else 5
            self.assertEqual(profile.seasonal_xp, base_xp[tg_id] + bonus)
        journal = await self.store.list_journal(self.season_id)
        self.assertEqual(len(journal), 3)
        self.assertTrue(all(event['kind'] == 'mass_chat' for event in journal))
        self.assertEqual(sorted(event['energy_granted'] for event in journal), [0, 2, 2])
        self.assertEqual(sum(item['energy_granted'] for item in report.per_target), 4)

    async def test_throw_weak_hit_on_frozen_target_gives_no_xp(self):
        await self.seed_profile(1, stock=3)
        await self.seed_profile(2, frozen_until=NOW + 120)
        report = await self.service.throw(1, 2, now=NOW, chat_id=CHAT,
                                          chat_participant_ids=[1, 2])
        self.assertEqual(report.outcome, 'freeze')
        self.assertEqual(report.xp_caster, 0)
        self.assertEqual(report.xp_target, 0)
        caster = await self.store.get_profile(1, self.season_id)
        target = await self.store.get_profile(2, self.season_id)
        self.assertEqual(caster.seasonal_xp, 0)
        self.assertEqual(target.seasonal_xp, 0)
        self.assertEqual(target.frozen_until, NOW + 120)
        self.assertEqual(report.stock_left, 2)

    async def test_mass_chat_replaces_cooldown_targets(self):
        await self.seed_profile(1, stock=5)
        await self.seed_profile(2)
        await self.seed_profile(3)
        caster = await self.store.get_profile(1, self.season_id)
        caster.cooldowns = {2: NOW - 60}
        await self.store.save_profile(caster)
        report = await self.service.throw_mass_chat(
            1, 2, chat_id=CHAT, participant_ids=[1, 2, 3], now=NOW)
        self.assertEqual({item['target_tg_id'] for item in report.per_target}, {3})
        self.assertEqual(report.stock_left, 4)  # списана 1 реальная цель
        # Запас на всё N=2 требовался при допуске; здесь он есть (5).
        self.assertEqual(len(await self.store.list_journal(self.season_id)), 1)

    async def test_mass_chat_requires_stock_for_full_n(self):
        await self.seed_profile(1, stock=2)
        await self.seed_profile(2)
        await self.seed_profile(3)
        await self.seed_profile(4)
        with self.assertRaises(models.InsufficientStock):
            await self.service.throw_mass_chat(
                1, 3, chat_id=CHAT, participant_ids=[1, 2, 3, 4], now=NOW)
        caster = await self.store.get_profile(1, self.season_id)
        self.assertEqual(caster.stock, 2)

    async def test_mass_chat_spends_only_for_real_targets(self):
        """Решение владельца 2026-12-15: списание по реальным целям."""
        await self.seed_profile(1, stock=5)
        await self.seed_profile(2)
        await self.seed_profile(3)
        report = await self.service.throw_mass_chat(
            1, 5, chat_id=CHAT, participant_ids=[1, 2, 3], now=NOW)
        self.assertEqual(report.salvo_size, 2)
        self.assertEqual(report.stock_left, 3)  # 5 - 2, не 5 - 5

    async def test_mass_chat_no_targets_raises(self):
        await self.seed_profile(1, stock=5)
        with self.assertRaises(models.NoTargetsAvailable):
            await self.service.throw_mass_chat(1, 2, chat_id=CHAT,
                                               participant_ids=[1], now=NOW)

    async def test_mass_chat_relation_filter(self):
        await self.seed_profile(1, stock=5, xp=100)
        await self.seed_profile(2, xp=50)
        await self.seed_profile(3, xp=150)
        report = await self.service.throw_mass_chat(
            1, 2, chat_id=CHAT, participant_ids=[1, 2, 3], now=NOW,
            relation='more')
        self.assertEqual([item['target_tg_id'] for item in report.per_target], [3])

    async def test_mass_chat_bad_count(self):
        await self.seed_profile(1, stock=5)
        with self.assertRaises(models.InvalidCommand):
            await self.service.throw_mass_chat(1, 6, chat_id=CHAT,
                                               participant_ids=[1, 2], now=NOW)
        with self.assertRaises(models.InvalidCommand):
            await self.service.throw_mass_chat(1, 0, chat_id=CHAT,
                                               participant_ids=[1, 2], now=NOW)

    async def test_mass_chat_creates_profiles_for_history_participants(self):
        """Участник истории беседы без профиля может стать целью «в чат N»."""
        await self.seed_profile(1, stock=5)
        await self.seed_profile(2)
        report = await self.service.throw_mass_chat(
            1, 2, chat_id=CHAT, participant_ids=[1, 2, 77], now=NOW)
        self.assertEqual({item['target_tg_id'] for item in report.per_target}, {2, 77})
        created = await self.store.get_profile(77, self.season_id)
        self.assertIsNotNone(created)
        self.assertEqual(created.frozen_until, NOW + 30)
        self.assertEqual(created.seasonal_xp, 5)

    async def test_mass_chat_dodge_victim_not_in_targets_is_persisted(self):
        """Случайная цель уворота вне списка целей тоже сохраняет заморозку."""
        await self.seed_profile(1, stock=5)
        await self.seed_profile(2)
        await self.seed_profile(3)
        await self.seed_profile(4)

        class DodgeThenFreeze:
            """Первый снежок — уворот, случайная цель (последняя из
            оставшихся, т.е. 4) — «Замёрз», второй снежок — промах."""

            def __init__(self):
                self.values = [0.92, 0.0, 0.0, 0.7]

            def random(self):
                return self.values.pop(0)

            def choice(self, seq):
                return seq[-1]

            def sample(self, seq, k):
                return list(seq)[:k]

        service = SnowballService(self.store, clock=lambda: self.now,
                                  rng_factory=DodgeThenFreeze)
        # Пул [2, 3, 4]: две цели — 2 и 3; случайная цель уворота — 4.
        report = await service.throw_mass_chat(
            1, 2, chat_id=CHAT, participant_ids=[1, 2, 3, 4], now=NOW)
        by_target = {item['target_tg_id']: item for item in report.per_target}
        self.assertEqual(set(by_target), {2, 3})
        self.assertEqual(by_target[2]['outcome'], 'dodge')
        self.assertEqual(by_target[2]['dodge_target_tg_id'], 4)
        self.assertEqual(by_target[2]['dodge_outcome'], 'freeze')
        self.assertEqual(by_target[2]['energy_granted'], 2)
        self.assertEqual((await self.store.get_profile(1, self.season_id)).energy, 2)
        self.assertEqual(by_target[3]['outcome'], 'miss')
        victim = await self.store.get_profile(4, self.season_id)
        self.assertEqual(victim.frozen_until, NOW + 30)
        self.assertEqual(victim.seasonal_xp, 5)
        self.assertEqual(report.stock_left, 3)
        # Журнал: три записи — цель 2 (уворот), случайная цель 4, цель 3 (промах).
        journal = await self.store.list_journal(self.season_id)
        self.assertEqual(sorted(event['target_tg_id'] for event in journal), [2, 3, 4])

    async def test_report_exposes_dodge_outcome(self):
        await self.seed_profile(1)
        await self.seed_profile(2)
        await self.seed_profile(31)

        class DodgeThenFreeze:
            def __init__(self):
                self.values = [0.92, 0.0, 0.0]

            def random(self):
                return self.values.pop(0)

            def choice(self, seq):
                return seq[0]

        service = SnowballService(self.store, clock=lambda: self.now,
                                  rng_factory=DodgeThenFreeze)
        report = await service.throw(1, 2, now=NOW, chat_id=CHAT,
                                     chat_participant_ids=[1, 2, 31])
        self.assertEqual(report.dodge_outcome, 'freeze')
        self.assertTrue(report.applied)

    async def test_dodge_random_victim_without_profile_is_created(self):
        """Случайная цель уворота из истории беседы без профиля создаётся."""
        await self.seed_profile(1)
        await self.seed_profile(2)

        class DodgeThenFreeze:
            def __init__(self):
                self.values = [0.92, 0.0, 0.0]

            def random(self):
                return self.values.pop(0)

            def choice(self, seq):
                return seq[0]

        service = SnowballService(self.store, clock=lambda: self.now,
                                  rng_factory=DodgeThenFreeze)
        report = await service.throw(1, 2, now=NOW, chat_id=CHAT,
                                     chat_participant_ids=[1, 2, 55])
        self.assertEqual(report.dodge_target_tg_id, 55)
        victim = await self.store.get_profile(55, self.season_id)
        self.assertIsNotNone(victim)
        self.assertEqual(victim.frozen_until, NOW + 30)
        self.assertEqual(victim.seasonal_xp, 5)

    async def test_set_fortress_visibility_is_idempotent(self):
        await self.seed_profile(1)
        key = tg_update_key(950)
        state = await self.service.set_fortress_visibility(
            1, False, now=NOW, command_key=key, username='anya',
            display_name='Аня')
        self.assertFalse(state['fortress_visible'])
        self.assertEqual(state['username'], 'anya')
        stored = await self.store.get_profile(1, self.season_id)
        self.assertFalse(stored.fortress_visible)
        replay = await self.service.set_fortress_visibility(
            1, False, now=NOW, command_key=key)
        self.assertTrue(replay.get('replayed'))
        self.assertFalse(replay['fortress_visible'])
        # Переключение обратно тем же методом.
        state = await self.service.set_fortress_visibility(1, True, now=NOW + 1)
        self.assertTrue(state['fortress_visible'])

    async def test_set_fortress_visibility_rejected_off_season(self):
        await self.seed_profile(1)
        off = snowball.season_bounds(self.season_id)[1]
        with self.assertRaises(models.SeasonClosed):
            await self.service.set_fortress_visibility(1, False, now=off)

    async def test_profile_names_reads_cached_names(self):
        profile = await self.seed_profile(1)
        profile.display_name = 'Аня'
        profile.username = 'anya'
        await self.store.save_profile(profile)
        names = await self.service.profile_names([1, 999])
        self.assertEqual(names[1], {'display_name': 'Аня', 'username': 'anya'})
        self.assertNotIn(999, names)

    # ---- сезон / журнал / топ ------------------------------------------

    async def test_off_season_commands_raise_season_closed(self):
        await self.seed_profile(1)
        await self.seed_profile(2)
        off = snowball.season_bounds(self.season_id)[1]
        with self.assertRaises(models.SeasonClosed):
            await self.service.throw(1, 2, now=off, chat_id=CHAT)
        with self.assertRaises(models.SeasonClosed):
            await self.service.throw_random(1, now=off, chat_id=CHAT)
        with self.assertRaises(models.SeasonClosed):
            await self.service.throw_mass_chat(1, 2, chat_id=CHAT,
                                               participant_ids=[1, 2], now=off)
        with self.assertRaises(models.SeasonClosed):
            await self.service.start_manual_craft(1, now=off)

    async def test_journal_and_top_scoped_to_caller(self):
        await self.seed_profile(1, xp=10)
        await self.seed_profile(2, xp=50)
        await self.seed_profile(3, xp=30)
        await self.service.throw(1, 2, now=NOW, chat_id=CHAT,
                                 chat_participant_ids=[1, 2])
        own = await self.service.get_journal(1, now=NOW + 1)
        self.assertEqual(len(own), 1)
        self.assertEqual(own[0]['caster_tg_id'], 1)
        self.assertEqual(await self.service.get_journal(3, now=NOW + 1), [])
        top = await self.service.chat_top(CHAT, now=NOW + 1)
        self.assertEqual([item['tg_id'] for item in top], [2, 1])  # 2: 50, 1: 10+10
        self.assertNotIn(3, [item['tg_id'] for item in top])

    async def test_purge_old_seasons(self):
        old = core.new_profile(1, 2024, NOW - 400 * 86400)
        new = core.new_profile(1, self.season_id, NOW)
        await self.store.insert_profile(old)
        await self.store.insert_profile(new)
        await self.store.add_journal_event({'season_id': 2024, 'created_at': NOW})
        await self.store.touch_participant(1, CHAT, 2024, NOW)
        await self.store.touch_participant(1, CHAT, self.season_id, NOW)
        result = await self.service.purge_old_seasons(now=NOW)
        self.assertEqual(result, {'profiles': 1, 'participants': 1, 'journal': 1})
        self.assertIsNotNone(await self.store.get_profile(1, self.season_id))

    # ---- прогрессия: покупка подуровней и стройка (дизайн v3) ----------

    async def _rich_profile(self, tg_id=11, energy=200):
        profile = core.new_profile(tg_id, self.season_id, self.now)
        profile.energy = energy
        await self.store.insert_profile(profile)
        return profile

    async def test_state_view_lists_all_seven_branches_with_next_step(self):
        await self._rich_profile(11, energy=10)
        state = await self.service.get_state(11, now=NOW)
        branches = state['branches']
        self.assertEqual([item['key'] for item in branches],
                         list(models.UPGRADE_BRANCHES))
        self.assertEqual(len(branches), 7)
        first = branches[0]
        self.assertEqual(first['title'], 'Склад')
        self.assertEqual(first['step'], 0)
        self.assertEqual(first['level'], 0)
        self.assertEqual(first['next_price'], 3)
        self.assertEqual(first['next_gain'], 4.0)
        self.assertEqual(first['next_step'], 1)
        self.assertTrue(first['next_is_jump'] is False)
        press = next(item for item in branches if item['key'] == 'press')
        self.assertEqual(press['next_gain'], 30.0)
        self.assertEqual(press['effect'], 0.0)
        self.assertEqual(state['build'], None)
        # Язык профиля — источник правды: после смены языка подписи EN.
        en = await self.service.set_language(11, 'en', now=NOW)
        self.assertEqual(en['branches'][0]['title'], 'Warehouse')
        polygon = next(item for item in en['branches'] if item['key'] == 'polygon')
        self.assertEqual(polygon['next_effect_id'], 'snot_icicle')
        self.assertEqual(polygon['next_effect_title'], 'Icicle Snot')

    async def test_buy_upgrade_spends_energy_and_queues_level_jump(self):
        await self._rich_profile(11, energy=100)
        state = await self.service.buy_upgrade(11, 'press', now=self.now)
        self.assertEqual(state['energy'], 97)
        self.assertEqual(state['upgrades']['press'], {'level': 1, 'energy_spent': 3})
        press = next(item for item in state['branches'] if item['key'] == 'press')
        self.assertEqual(press['step'], 1)
        self.assertEqual(press['effect'], 30.0)
        self.assertEqual(press['next_price'], 4)
        self.assertIsNone(state['build'])
        await self.service.buy_upgrade(11, 'press', now=self.now)
        third = await self.service.buy_upgrade(11, 'press', now=self.now)
        self.assertEqual(third['upgrades']['press'], {'level': 3, 'energy_spent': 12})
        self.assertEqual(third['energy'], 88)
        self.assertEqual(third['build']['branch'], 'press')
        self.assertEqual(third['build']['step'], 3)
        self.assertEqual(third['build']['ends_at'], self.now + 2 * 3600)
        press = next(item for item in third['branches'] if item['key'] == 'press')
        self.assertTrue(press['building'])
        self.assertEqual(press['level'], 1)
        self.assertEqual(press['effect'], 60.0)  # действует на шаг меньше
        # Один заказ за раз: пока скачок Пресса строится, шаги 1–2 Тира
        # (мгновенные подуровни) купить можно, а скачок уровня — уже нет.
        await self.service.buy_upgrade(11, 'range', now=self.now)
        await self.service.buy_upgrade(11, 'range', now=self.now)
        with self.assertRaises(models.InvalidCommand) as ctx:
            await self.service.buy_upgrade(11, 'range', now=self.now)
        self.assertEqual(ctx.exception.code, 'build_in_progress')
        with self.assertRaises(models.InvalidCommand) as ctx:
            await self.service.buy_upgrade(11, 'press', now=self.now)
        self.assertEqual(ctx.exception.code, 'build_in_progress')
        # Через 2 часа таймер ленивый: заказ закрыт, скачок действует.
        later = self.now + 2 * 3600
        state = await self.service.get_state(11, now=later)
        self.assertIsNone(state['build'])
        press = next(item for item in state['branches'] if item['key'] == 'press')
        self.assertFalse(press['building'])
        self.assertEqual(press['effect'], 89.0)

    async def test_buy_upgrade_errors_and_idempotent_replay(self):
        await self._rich_profile(11, energy=2)
        with self.assertRaises(models.NotEnoughEnergy) as ctx:
            await self.service.buy_upgrade(11, 'warehouse', now=self.now)
        self.assertEqual(ctx.exception.code, 'not_enough_energy')
        with self.assertRaises(models.InvalidCommand) as ctx:
            await self.service.buy_upgrade(11, 'guardhouse', now=self.now)
        self.assertEqual(ctx.exception.code, 'bad_branch')
        self.assertIsNotNone(await self.store.get_profile(11, self.season_id))
        # Идемпотентность: тот же request_id возвращает кэш и не списывает дважды.
        await self._rich_profile(12, energy=50)
        key = app_key(12, 'upgrade:warehouse', None, self.season_id, 'upg-00000001')
        first = await self.service.buy_upgrade(12, 'warehouse', now=self.now, command_key=key)
        replay = await self.service.buy_upgrade(12, 'warehouse', now=self.now, command_key=key)
        self.assertEqual(first['energy'], 47)
        self.assertEqual(replay['energy'], 47)
        self.assertTrue(replay.get('replayed'))
        profile = await self.store.get_profile(12, self.season_id)
        self.assertEqual(profile.upgrades['warehouse'], {'level': 1, 'energy_spent': 3})
        # Отказ правил освобождает ключ: новый запрос с тем же ключом проходит.
        await self._rich_profile(13, energy=0)
        bad_key = app_key(13, 'upgrade:press', None, self.season_id, 'upg-00000002')
        with self.assertRaises(models.NotEnoughEnergy):
            await self.service.buy_upgrade(13, 'press', now=self.now, command_key=bad_key)
        self.assertIsNone(await self.store.get_command(bad_key))
        profile13 = await self.store.get_profile(13, self.season_id)
        profile13.energy = 5
        await self.store.save_profile(profile13)
        ok = await self.service.buy_upgrade(13, 'press', now=self.now, command_key=bad_key)
        self.assertEqual(ok['upgrades']['press']['level'], 1)

    async def test_buy_upgrade_off_season_and_lazy_build_completion_persists(self):
        await self._rich_profile(11, energy=100)
        await self.service.buy_upgrade(11, 'walls', now=self.now)
        await self.service.buy_upgrade(11, 'walls', now=self.now)
        await self.service.buy_upgrade(11, 'walls', now=self.now)
        later = self.now + 2 * 3600
        await self.service.get_state(11, now=later)
        stored = await self.store.get_profile(11, self.season_id)
        self.assertIsNone(stored.build)

    async def test_upgrades_feed_production_capacity_and_freeze_effect(self):
        profile = core.new_profile(1, self.season_id, self.now)
        profile.energy = 100
        profile.upgrades = {'workshop': {'level': 3, 'energy_spent': 12},
                            'warehouse': {'level': 3, 'energy_spent': 12}}
        profile.stock = 0
        profile.last_production_at = self.now
        await self.store.insert_profile(profile)
        state = await self.service.get_state(1, now=self.now)
        self.assertEqual(state['capacity'], 16)
        self.assertAlmostEqual(state['production_rate'], (1.0 / 3600.0) * 2.9)
        later = await self.service.get_state(1, now=self.now + 2 * 3600)
        self.assertEqual(later['stock'], 5)  # floor(2*3600 * 2.9/3600) = 5
        self.assertGreater(later['seconds_to_next_snowball'], 0.0)
        self.assertLess(later['seconds_to_next_snowball'], 3600 / 2.9)

    async def test_lazy_purge_removes_old_seasons_after_language_carryover(self):
        old = core.new_profile(77, 2024, NOW - 400 * 86400, language='en')
        old.energy = 50
        old.upgrades = {'press': {'level': 5, 'energy_spent': 30}}
        await self.store.insert_profile(old)
        state = await self.service.get_state(77, now=NOW)
        self.assertEqual(state['language'], 'en')
        self.assertEqual(state['energy'], 0)
        self.assertEqual(state['upgrades'], {})
        self.assertIsNone(await self.store.get_profile(77, 2024))

    async def test_first_player_purge_preserves_another_players_language(self):
        await self.store.insert_profile(core.new_profile(71, 2024, NOW, language='ru'))
        await self.store.insert_profile(core.new_profile(72, 2024, NOW, language='en'))
        await self.service.get_state(71, now=NOW)
        self.assertIsNone(await self.store.get_profile(72, 2024))
        state = await self.service.get_state(72, now=NOW, language='ru')
        self.assertEqual(state['language'], 'en')

    async def test_keys_format(self):
        self.assertEqual(tg_update_key(123), 'tg_update:123')
        self.assertEqual(app_key(7, 'craft', None, 2025), 'app:7:craft:self:2025')
        self.assertEqual(app_key(7, 'throw', 42, 2025), 'app:7:throw:42:2025')

    async def test_report_roundtrip(self):
        report = CommandReport(kind='salvo', outcome='freeze', outcomes=['miss', 'freeze'],
                               salvo_size=3, target_tg_id=2, effect_id='sneeze',
                               energy_granted=2, xp_caster=10, xp_target=5,
                               xp_others={'5': 5}, cooldown_registered=True,
                               stock_left=1, per_target=[{'target_tg_id': 2}])
        restored = CommandReport.from_dict(report.to_dict())
        self.assertEqual(restored.to_dict(), report.to_dict())


if __name__ == '__main__':
    unittest.main()
