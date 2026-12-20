"""«Снежки» — тесты сезонных достижений (`snowball/achievements.py`).

Проверяют: реестр и цели, счётчики профиля и сериализацию, подсчёт в ядре
в точках наград, выдачу в доменном сервисе (CAS, идемпотентность), строку
в отчёте о броске, API `/api/snowball/achievements` и рендер в боте.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import time
import unittest
from datetime import datetime, timezone
from urllib.parse import urlencode

os.environ.setdefault('MONGO_URI', 'mongodb://localhost:27017')
os.environ.setdefault('TELEGRAM_TOKEN', '123456:TESTTOKEN')
os.environ.setdefault('ADMIN_ID', '12345')

try:
    from mongomock_motor import AsyncMongoMockClient
except ImportError:  # pragma: no cover
    AsyncMongoMockClient = None

import snowball
from snowball import achievements, core, models
from snowball.service import CommandReport, SnowballService
from snowball.store import SnowballStore

CHAT = -1001
TEST_BOT_TOKEN = '123456:TESTTOKEN'


def _test_now() -> float:
    moment = datetime.now(timezone.utc).timestamp()
    if snowball.season_id_for(moment) is not None:
        return float(int(moment))
    return datetime(2026, 12, 1, 12, 0, 0, tzinfo=timezone.utc).timestamp()


NOW = _test_now()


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


# ---------------------------------------------------------------------------
# Реестр и чистая логика
# ---------------------------------------------------------------------------

class RegistryTests(unittest.TestCase):
    def test_registry_is_valid_and_unique(self):
        self.assertEqual(achievements.validate_registry(), [])
        ids = [item.id for item in achievements.ACHIEVEMENTS]
        self.assertEqual(len(ids), len(set(ids)))
        self.assertEqual(len(ids), 24)
        self.assertEqual(set(ids), set(achievements.ACHIEVEMENT_IDS))

    def test_tier_counts_are_eight_each(self):
        counts = {tier: sum(1 for item in achievements.ACHIEVEMENTS
                            if item.tier == tier)
                  for tier in achievements.TIERS}
        self.assertEqual(counts, {'bronze': 8, 'silver': 8, 'gold': 8})

    def test_effect_and_branch_goals_match_core_registries(self):
        self.assertEqual(achievements.GOAL_SEEN_BASE_EFFECTS,
                         len(models.DEFAULT_EFFECTS))
        self.assertEqual(achievements.GOAL_SEEN_EFFECTS,
                         len(models.DEFAULT_EFFECTS) + len(models.POLYGON_EFFECTS))
        self.assertEqual(achievements.GOAL_BRANCH_BEST, models.UPGRADE_STEPS)
        self.assertEqual(achievements.GOAL_BRANCHES_MAX,
                         len(models.UPGRADE_BRANCHES))

    def test_every_achievement_has_ru_and_en_copy(self):
        for item in achievements.ACHIEVEMENTS:
            with self.subTest(item=item.id):
                self.assertTrue(item.title_ru.strip())
                self.assertTrue(item.title_en.strip())
                self.assertTrue(item.desc_ru.strip())
                self.assertTrue(item.desc_en.strip())
                self.assertIn(item.tier, achievements.TIERS)
                self.assertGreaterEqual(item.goal, 1)
                self.assertEqual(item.title('en'), item.title_en)
                self.assertEqual(item.description('ru'), item.desc_ru)

    def test_evaluate_and_unlock_are_idempotent(self):
        profile = models.new_profile(1, snowball.season_id_for(NOW) or 2026, NOW)
        self.assertEqual(achievements.evaluate(profile), [])
        profile.bump_stat('throws', 1)
        profile.bump_stat('freezes', 1)
        gained = achievements.unlock(profile, NOW + 5)
        self.assertEqual(gained, ['first_throw', 'first_freeze'])
        self.assertEqual(profile.achievements['first_throw'], NOW + 5)
        self.assertEqual(achievements.unlock(profile, NOW + 9), [])
        self.assertEqual(achievements.unlocked_ids(profile),
                         ['first_throw', 'first_freeze'])

    def test_view_progress_is_clamped_and_localized(self):
        profile = models.new_profile(1, 2026, NOW)
        profile.bump_stat('throws', 300)
        view = {item['id']: item for item in achievements.view(profile, 'ru')}
        self.assertEqual(view['throws_250']['current'],
                         view['throws_250']['goal'])
        self.assertFalse(view['throws_250']['unlocked'])  # ещё не выдано
        # Прогресс считается от счётчиков, даже если выдача ещё не наступила.
        self.assertEqual(view['first_throw']['current'], 1)
        self.assertFalse(view['first_throw']['unlocked'])
        en = {item['id']: item for item in achievements.view(profile, 'en')}
        self.assertEqual(en['first_throw']['title'], 'Season opener')

    def test_format_unlocked_lines_caps_and_joins(self):
        text = achievements.format_unlocked_lines(
            ['first_throw', 'first_freeze', 'dodge_10', 'counter_10'], 'ru')
        self.assertIn('🥌', text)
        self.assertIn(',', text)
        self.assertTrue(text.endswith('…'))
        short = achievements.format_unlocked_lines(['first_throw'], 'en')
        self.assertEqual(short, '🥌 Season opener')
        self.assertEqual(achievements.format_unlocked_lines([]), '')

    def test_special_stats_count_from_profile_state(self):
        profile = models.new_profile(1, 2026, NOW)
        profile.seasonal_xp = 500
        profile.seen_effects = [effect.id for effect in models.DEFAULT_EFFECTS]
        profile.upgrades['walls'] = {'level': 25, 'energy_spent': 576}
        profile.remember_frozen_target(7)
        profile.remember_frozen_target(7)
        profile.remember_frozen_target(8)
        self.assertEqual(achievements.achievement_value(
            profile, achievements.STAT_SEASONAL_XP), 500)
        self.assertEqual(achievements.achievement_value(
            profile, achievements.STAT_SEEN_BASE_EFFECTS),
            len(models.DEFAULT_EFFECTS))
        self.assertEqual(achievements.achievement_value(
            profile, achievements.STAT_BRANCH_BEST), 25)
        self.assertEqual(achievements.achievement_value(
            profile, achievements.STAT_UNIQUE_TARGETS), 2)
        # «Стены» прокачаны до предела — одна ветка из семи.
        self.assertEqual(achievements.achievement_value(
            profile, achievements.STAT_BRANCHES_MAX), 1)


# ---------------------------------------------------------------------------
# Профиль: счётчики и сериализация
# ---------------------------------------------------------------------------

class ProfileStatsTests(unittest.TestCase):
    def test_bump_stat_clamps_and_keeps_type(self):
        profile = models.new_profile(1, 2026, NOW)
        self.assertEqual(profile.stat('throws'), 0)
        self.assertEqual(profile.bump_stat('throws'), 1)
        self.assertEqual(profile.bump_stat('throws', 4), 5)
        self.assertEqual(profile.bump_stat('throws', -100), 0)
        self.assertEqual(profile.stat('unknown_stat'), 0)

    def test_combo_stats_drive_new_achievements(self):
        profile = models.new_profile(1, 2026, NOW)
        profile.bump_stat('stacks_3', 20)
        profile.bump_stat('effect_duplicates', 5)
        view = {item['id']: item for item in achievements.view(profile, 'ru')}
        # view показывает прогресс с ограничением целью.
        self.assertEqual(view['triple_wrap']['current'],
                         view['triple_wrap']['goal'])
        self.assertEqual(view['stack_master']['current'], 20)
        self.assertEqual(view['effect_dupe']['current'], 5)
        self.assertTrue(all(view[key]['unlocked'] is False
                            for key in ('triple_wrap', 'stack_master',
                                        'effect_dupe')))
        # Выдача — отдельным шагом (unlock), а не при построении view.
        gained = achievements.unlock(profile, now=NOW)
        self.assertEqual(set(gained), {'triple_wrap', 'stack_master',
                                       'effect_dupe'})
        self.assertTrue(profile.achievements.get('stack_master'))

    def test_document_roundtrip_keeps_achievement_fields(self):
        profile = models.new_profile(1, 2026, NOW)
        profile.bump_stat('freezes', 3)
        profile.achievements['first_freeze'] = NOW + 1
        profile.remember_frozen_target(42)
        restored = models.Profile.from_document(profile.to_document())
        self.assertEqual(restored.stats, {'freezes': 3})
        self.assertEqual(restored.achievements, {'first_freeze': NOW + 1})
        self.assertEqual(restored.frozen_targets, [42])

    def test_old_document_without_fields_gets_defaults(self):
        document = models.new_profile(1, 2026, NOW).to_document()
        for key in ('stats', 'achievements', 'frozen_targets'):
            document.pop(key, None)
        restored = models.Profile.from_document(document)
        self.assertEqual(restored.stats, {})
        self.assertEqual(restored.achievements, {})
        self.assertEqual(restored.frozen_targets, [])

    def test_corrupt_values_are_dropped_not_fatal(self):
        document = models.new_profile(1, 2026, NOW).to_document()
        document['stats'] = {'throws': '7', 'bad': object()}
        document['achievements'] = {'first_throw': 'not-a-number'}
        document['frozen_targets'] = ['5', None, 5, 'x']
        restored = models.Profile.from_document(document)
        self.assertEqual(restored.stats, {'throws': 7})
        self.assertEqual(restored.achievements, {})
        self.assertEqual(restored.frozen_targets, [5])

    def test_remember_frozen_target_caps_without_losing_fresh(self):
        profile = models.new_profile(1, 2026, NOW)
        limit = models.Profile.FROZEN_TARGETS_LIMIT
        for tg_id in range(limit + 5):
            profile.remember_frozen_target(tg_id)
        self.assertEqual(len(profile.frozen_targets), limit)
        self.assertIn(limit + 4, profile.frozen_targets)
        self.assertNotIn(0, profile.frozen_targets)
        # Повторное воспоминание не дублирует.
        profile.remember_frozen_target(limit + 4)
        self.assertEqual(profile.frozen_targets.count(limit + 4), 1)


# ---------------------------------------------------------------------------
# Ядро: подсчёт в точках наград
# ---------------------------------------------------------------------------

class CoreStatsTests(unittest.TestCase):
    def setUp(self):
        self.season = snowball.season_id_for(NOW) or 2026
        self.caster = models.new_profile(1, self.season, NOW)
        self.target = models.new_profile(2, self.season, NOW)

    def test_spend_stock_counts_throws(self):
        self.assertEqual(core.spend_stock(self.caster, 3, NOW), 0)
        self.assertEqual(self.caster.stat('throws'), 3)
        with self.assertRaises(models.InsufficientStock):
            core.spend_stock(self.caster, 1, NOW)
        self.assertEqual(self.caster.stat('throws'), 3)  # неудачный брос не считается

    def test_freeze_hit_counts_freezes_energy_and_target(self):
        resolution = core.run_single(self.caster, self.target, NOW,
                                     FixedRandom())
        self.assertEqual(resolution.outcome, core.Outcome.FREEZE)
        self.assertEqual(self.caster.stat('freezes'), 1)
        self.assertEqual(self.caster.stat('energy_earned'),
                         resolution.energy.total)
        self.assertEqual(self.caster.frozen_targets, [2])
        # Повторная заморозка той же цели считается, но не дублирует цель.
        core.run_single(self.caster, self.target, NOW + 10, FixedRandom())
        self.assertEqual(self.caster.stat('freezes'), 2)
        self.assertEqual(self.caster.frozen_targets, [2])

    def test_dodge_stats_go_to_the_dodger(self):
        # Уворот цели, случайная цель31 замерзает.
        values = [0.92, 0.0, 0.0]  # dodge, затем freeze и эффект
        caster, target = self.caster, self.target
        third = models.new_profile(31, self.season, NOW)
        resolution = core.run_single(caster, target, NOW,
                                     FirstRandom(list(values)),
                                     chat_participants=[caster, target, third])
        self.assertEqual(resolution.outcome, core.Outcome.DODGE)
        self.assertEqual(resolution.dodge_target_id, 31)
        # Уворот засчитан жертве, заморозка случайной цели — бросавшему.
        self.assertEqual(target.stat('dodges'), 1)
        self.assertEqual(caster.stat('freezes'), 1)
        self.assertEqual(caster.frozen_targets, [31])
        self.assertIsNotNone(third.frozen_until)
        self.assertEqual(third.stat('freezes'), 0)  # жертва не «замораживала»
        self.assertEqual(caster.stat('dodges'), 0)

    def test_counter_stats_go_to_the_counter_thrower(self):
        # Контратака цели, контр-снежок промахивается (0.99 → counter, затем miss).
        resolution = core.run_single(self.caster, self.target, NOW,
                                     FirstRandom([0.99, 0.60]))
        self.assertEqual(resolution.outcome, core.Outcome.COUNTER)
        self.assertEqual(self.target.stat('counters'), 1)
        self.assertEqual(self.caster.stat('counters'), 0)
        # Контратака-уворот: жертва контр-снежка увернулась.
        resolution2 = core.run_single(self.caster, self.target, NOW + 100,
                                     FirstRandom([0.99, 0.92]))
        self.assertEqual(resolution2.counter_outcome, core.Outcome.DODGE)
        self.assertEqual(self.caster.stat('dodges'), 1)

    def test_manual_craft_counts_once_per_completion(self):
        core.start_manual_craft(self.caster, NOW)
        self.assertFalse(core.apply_manual_craft(self.caster, NOW + 60))
        self.assertEqual(self.caster.stat('crafted'), 0)
        self.assertTrue(core.apply_manual_craft(self.caster, NOW + 1000))
        self.assertEqual(self.caster.stat('crafted'), 1)
        self.assertFalse(core.apply_manual_craft(self.caster, NOW + 2000))
        self.assertEqual(self.caster.stat('crafted'), 1)

    def test_buy_upgrade_counts_purchases(self):
        # Цены первых шагов: 3 и 4; на 7 ⚡ третий шаг (5) уже не по карману.
        self.caster.energy = 7
        core.buy_upgrade(self.caster, 'warehouse', NOW)
        core.buy_upgrade(self.caster, 'warehouse', NOW)
        self.assertEqual(self.caster.stat('upgrades'), 2)
        with self.assertRaises(models.NotEnoughEnergy):
            core.buy_upgrade(self.caster, 'warehouse', NOW)
        self.assertEqual(self.caster.stat('upgrades'), 2)


# ---------------------------------------------------------------------------
# Сервис: выдача с CAS-записью
# ---------------------------------------------------------------------------

@unittest.skipIf(AsyncMongoMockClient is None, 'нужен mongomock-motor')
class ServiceAchievementTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.db = AsyncMongoMockClient().test
        self.store = SnowballStore(self.db)
        await self.store.ensure_indexes()
        self.now = NOW
        self.service = SnowballService(self.store, clock=lambda: self.now,
                                       rng_factory=FixedRandom)
        self.season_id = snowball.season_id_for(NOW)

    async def seed_profile(self, tg_id, *, stock=3, xp=0, energy=0):
        profile = core.new_profile(tg_id, self.season_id, self.now)
        profile.stock = stock
        profile.seasonal_xp = xp
        profile.energy = energy
        await self.store.insert_profile(profile)
        return profile

    async def test_throw_unlocks_and_persists_once(self):
        await self.seed_profile(1, stock=5)
        await self.seed_profile(2)
        report = await self.service.throw(1, 2, now=self.now, chat_id=CHAT,
                                          chat_participant_ids=[1, 2],
                                          command_key='tg_update:10')
        self.assertEqual(report.unlocked, ['first_throw', 'first_freeze'])
        caster = await self.store.get_profile(1, self.season_id)
        self.assertIn('first_throw', caster.achievements)
        self.assertIn('first_freeze', caster.achievements)
        self.assertEqual(caster.stat('throws'), 1)
        self.assertEqual(caster.stat('freezes'), 1)
        self.assertEqual(caster.frozen_targets, [2])
        target = await self.store.get_profile(2, self.season_id)
        self.assertEqual(target.achievements, {})

        # Второй бросок после кулдауна — без повторной выдачи.
        self.now = NOW + 13 * 3600
        report2 = await self.service.throw(1, 2, now=self.now, chat_id=CHAT,
                                           chat_participant_ids=[1, 2],
                                           command_key='tg_update:11')
        self.assertEqual(report2.unlocked, [])
        self.assertEqual(report2.outcome, 'freeze')
        caster = await self.store.get_profile(1, self.season_id)
        self.assertEqual(caster.stat('throws'), 2)
        self.assertEqual(len(caster.achievements), 2)

    async def test_replayed_command_keeps_unlock_line(self):
        await self.seed_profile(1, stock=5)
        await self.seed_profile(2)
        first = await self.service.throw(1, 2, now=self.now, chat_id=CHAT,
                                         chat_participant_ids=[1, 2],
                                         command_key='tg_update:20')
        replay = await self.service.throw(1, 2, now=self.now, chat_id=CHAT,
                                          chat_participant_ids=[1, 2],
                                          command_key='tg_update:20')
        self.assertTrue(replay.replayed)
        self.assertEqual(replay.unlocked, first.unlocked)
        self.assertEqual(replay.unlocked, ['first_throw', 'first_freeze'])
        # Кэш идемпотентности переживает сериализацию.
        restored = CommandReport.from_dict(replay.to_dict())
        self.assertEqual(restored.unlocked, ['first_throw', 'first_freeze'])

    async def test_salvo_counts_every_thrown_snowball(self):
        await self.seed_profile(1, stock=5)
        await self.seed_profile(2)
        # 2 промаха, затем «Замёрз»; хвост серии впустую, но броски учтены.
        service = SnowballService(self.store, clock=lambda: self.now,
                                  rng_factory=lambda: FirstRandom([0.7, 0.7, 0.0, 0.0]))
        report = await service.throw(1, 2, now=self.now, count=5, chat_id=CHAT,
                                     chat_participant_ids=[1, 2],
                                     command_key='tg_update:30')
        self.assertEqual(report.kind, 'salvo')
        caster = await self.store.get_profile(1, self.season_id)
        self.assertEqual(caster.stat('throws'), 5)

    async def test_dodge_and_counter_reach_the_right_profiles(self):
        await self.seed_profile(1, stock=5)
        await self.seed_profile(2, stock=5)
        await self.seed_profile(31)
        dodge_service = SnowballService(
            self.store, clock=lambda: self.now,
            rng_factory=lambda: FirstRandom([0.92, 0.0, 0.0]))
        await dodge_service.throw(1, 2, now=self.now, chat_id=CHAT,
                                  chat_participant_ids=[1, 2, 31],
                                  command_key='tg_update:40')
        target = await self.store.get_profile(2, self.season_id)
        self.assertEqual(target.stat('dodges'), 1)

        counter_service = SnowballService(
            self.store, clock=lambda: self.now,
            rng_factory=lambda: FirstRandom([0.99, 0.60]))
        self.now = NOW + 13 * 3600
        await counter_service.throw(1, 2, now=self.now, chat_id=CHAT,
                                    chat_participant_ids=[1, 2, 31],
                                    command_key='tg_update:41')
        target = await self.store.get_profile(2, self.season_id)
        self.assertEqual(target.stat('counters'), 1)

    async def test_mass_chat_unlocks_caster_achievements(self):
        await self.seed_profile(1, stock=5)
        await self.seed_profile(2)
        await self.seed_profile(3)
        report = await self.service.throw_mass_chat(1, 2, chat_id=CHAT,
                                                    participant_ids=[1, 2, 3],
                                                    now=self.now,
                                                    command_key='tg_update:50')
        self.assertEqual(report.kind, 'mass_chat')
        self.assertEqual(report.unlocked, ['first_throw', 'first_freeze'])
        caster = await self.store.get_profile(1, self.season_id)
        self.assertEqual(caster.stat('throws'), 2)
        self.assertEqual(caster.stat('freezes'), 2)
        self.assertEqual(len(caster.achievements), 2)

    async def test_buy_upgrade_unlocks_first_brick(self):
        await self.seed_profile(1, energy=10)
        state = await self.service.buy_upgrade(1, 'warehouse', now=self.now,
                                               command_key='app:1:upgrade::2026:x')
        self.assertIn('first_upgrade', state['achievements_unlocked'])
        self.assertEqual(state['achievements_total'],
                         len(achievements.ACHIEVEMENTS))
        profile = await self.store.get_profile(1, self.season_id)
        self.assertIn('first_upgrade', profile.achievements)
        self.assertEqual(profile.stat('upgrades'), 1)

    async def test_manual_craft_completion_counts_and_unlocks(self):
        profile = await self.seed_profile(1, stock=2)
        profile.stats['crafted'] = 9
        await self.store.save_profile(profile)
        await self.service.start_manual_craft(1, now=self.now,
                                              command_key='app:1:craft::2026:a')
        self.now = self.now + 16 * 60
        state = await self.service.collect_manual_craft(1, now=self.now)
        self.assertIn('craft_10', state['achievements_unlocked'])
        stored = await self.store.get_profile(1, self.season_id)
        self.assertEqual(stored.stat('crafted'), 10)
        self.assertIn('craft_10', stored.achievements)

    async def test_achievements_view_unlocks_pending_and_persists(self):
        # Профиль до выпуска достижений: XP уже есть, счётчиков нет.
        await self.seed_profile(1, xp=600)
        view = await self.service.achievements_view(1, now=self.now)
        self.assertTrue(view['season_active'])
        self.assertEqual(view['total'], len(achievements.ACHIEVEMENTS))
        self.assertIn('xp_500', view['unlocked'])
        self.assertEqual(view['unlocked_count'], len(view['unlocked']))
        ids = [item['id'] for item in view['achievements']]
        self.assertEqual(ids, list(achievements.ACHIEVEMENT_IDS))
        xp_item = next(item for item in view['achievements']
                       if item['id'] == 'xp_500')
        self.assertTrue(xp_item['unlocked'])
        self.assertIsNotNone(xp_item['unlocked_at'])
        # Выдача сохранена тем же чтением.
        stored = await self.store.get_profile(1, self.season_id)
        self.assertIn('xp_500', stored.achievements)
        # Повторный просмотр без прогресса — без новых выдач.
        again = await self.service.achievements_view(1, now=self.now)
        self.assertEqual(again['unlocked'], view['unlocked'])

    async def test_achievements_view_off_season(self):
        off = snowball.season_bounds(self.season_id)[1] + 100
        view = await self.service.achievements_view(1, now=off)
        self.assertFalse(view['season_active'])
        self.assertEqual(view['achievements'], [])
        self.assertEqual(view['unlocked_count'], 0)
        self.assertIsNone(await self.store.get_profile(1, self.season_id))

    async def test_fortress_overview_exposes_achievement_counts(self):
        await self.seed_profile(1, xp=42)
        view = await self.service.fortress_overview(1, 1, now=self.now)
        self.assertEqual(view['achievements_total'],
                         len(achievements.ACHIEVEMENTS))
        self.assertEqual(view['achievements_unlocked'], 0)


# ---------------------------------------------------------------------------
# HTTP API
# ---------------------------------------------------------------------------

def build_init_data(user_id: int, *, bot_token: str = TEST_BOT_TOKEN,
                    auth_date: int | None = None) -> str:
    user_json = json.dumps({'id': user_id, 'first_name': 'Тест'},
                           separators=(',', ':'), ensure_ascii=False)
    fields = {
        'auth_date': str(int(time.time()) if auth_date is None else auth_date),
        'query_id': 'AAHdF6IQAAAAAN0XohDhrOrc',
        'user': user_json,
    }
    check_string = '\n'.join(f'{k}={fields[k]}' for k in sorted(fields))
    secret = hmac.new(b'WebAppData', bot_token.encode('utf-8'),
                      hashlib.sha256).digest()
    fields['hash'] = hmac.new(secret, check_string.encode('utf-8'),
                              hashlib.sha256).hexdigest()
    return urlencode(fields)


def auth_headers(tg_id: int) -> dict[str, str]:
    return {'Authorization': f'tma {build_init_data(tg_id)}'}


@unittest.skipIf(AsyncMongoMockClient is None, 'нужен mongomock-motor')
class ApiAchievementTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        from aiohttp import web
        from aiohttp.test_utils import TestClient, TestServer
        import snowball_api

        self.db = AsyncMongoMockClient().test
        self.store = SnowballStore(self.db)
        await self.store.ensure_indexes()
        self.now = NOW
        self.service = SnowballService(self.store, clock=lambda: self.now,
                                       rng_factory=FixedRandom)
        app = web.Application()
        snowball_api.register_snowball_routes(
            app, self.db, bot_token=TEST_BOT_TOKEN, service=self.service)
        self.client = TestClient(TestServer(app))
        await self.client.start_server()

    async def asyncTearDown(self):
        await self.client.close()

    async def test_achievements_requires_auth(self):
        resp = await self.client.get('/api/snowball/achievements')
        self.assertEqual(resp.status, 401)
        self.assertEqual((await resp.json())['error'], 'unauthorized')

    async def test_achievements_returns_full_registry_with_progress(self):
        profile = core.new_profile(1, snowball.season_id_for(NOW), NOW)
        profile.seasonal_xp = 600
        await self.store.insert_profile(profile)
        resp = await self.client.get('/api/snowball/achievements',
                                     headers=auth_headers(1))
        self.assertEqual(resp.status, 200)
        data = await resp.json()
        self.assertTrue(data['ok'])
        self.assertTrue(data['season_active'])
        self.assertEqual(data['total'], len(achievements.ACHIEVEMENTS))
        self.assertEqual(len(data['achievements']), data['total'])
        self.assertIn('xp_500', data['unlocked'])
        self.assertEqual(data['unlocked_count'], len(data['unlocked']))
        by_id = {item['id']: item for item in data['achievements']}
        self.assertEqual(by_id['first_throw']['icon'], '🥌')
        self.assertEqual(by_id['first_throw']['goal'], 1)
        self.assertTrue(by_id['xp_500']['unlocked'])
        self.assertFalse(by_id['throws_250']['unlocked'])
        self.assertEqual(by_id['throws_250']['current'], 0)

    async def test_achievements_language_query(self):
        resp = await self.client.get('/api/snowball/achievements?language=en',
                                     headers=auth_headers(7))
        self.assertEqual(resp.status, 200)
        data = await resp.json()
        self.assertEqual(data['language'], 'en')
        first = data['achievements'][0]
        self.assertEqual(first['title'], 'Season opener')

    async def test_achievements_rate_limited(self):
        statuses = []
        for _ in range(65):
            resp = await self.client.get('/api/snowball/achievements',
                                         headers=auth_headers(3))
            statuses.append(resp.status)
        self.assertIn(429, statuses)


# ---------------------------------------------------------------------------
# Рендер в боте
# ---------------------------------------------------------------------------

class HandlerRenderTests(unittest.TestCase):
    def test_fortress_card_shows_achievement_counts(self):
        from handlers.snowball import _fortress_card

        view = {'display_name': 'Тестер', 'username': None, 'seasonal_xp': 42,
                'freeze_seconds': 0, 'effect_title': None, 'own': True,
                'stock': 3, 'capacity': 5, 'energy': 7,
                'branches': [{'title': 'Склад', 'level': 1, 'steps': 3,
                              'building': False}],
                'achievements_unlocked': 5, 'achievements_total': 24}
        text = _fortress_card(view, 'fallback')
        self.assertIn('🏅 Достижений: 5/24', text)
        # Старая карточка без полей достижений не падает.
        del view['achievements_unlocked']
        del view['achievements_total']
        self.assertNotIn('🏅', _fortress_card(view, 'fallback'))

    def test_throw_report_appends_achievement_line(self):
        from handlers.snowball import render_single_report

        report = CommandReport(kind='single', outcome='freeze',
                               target_tg_id=2, effect_id='sneeze',
                               energy_granted=2, xp_caster=10, xp_target=5,
                               stock_left=2, unlocked=['first_throw',
                                                       'first_freeze'])
        text = render_single_report(report, lang='ru', names={}, caster_id=1,
                                    config=models.DEFAULT_CONFIG)
        self.assertIn('🏅 Достижение: 🥌 Сезон открыт, 🧊 Тридцать секунд', text)
        self.assertTrue(text.splitlines()[-1].startswith('🏅'))

    def test_achievement_list_text_in_ru_and_en(self):
        from handlers.snowball import _achievements_text

        view = {
            'unlocked_count': 1, 'total': 2,
            'achievements': [
                {'id': 'first_throw', 'icon': '🥌', 'tier': 'bronze',
                 'title': 'Сезон открыт',
                 'desc': 'Первый снежок улетел в чат.',
                 'unlocked': True, 'unlocked_at': NOW, 'current': 1, 'goal': 1},
                {'id': 'throws_250', 'icon': '🎯', 'tier': 'gold',
                 'title': 'Снежная буря',
                 'desc': 'Двести пятьдесят бросков.',
                 'unlocked': False, 'unlocked_at': None,
                 'current': 12, 'goal': 250},
            ],
        }
        ru = _achievements_text(view, 'ru')
        self.assertIn('🏅 Достижения: 1 из 2', ru)
        self.assertIn('✅ 🥌 Сезон открыт', ru)
        self.assertIn('🔒 🎯 Снежная буря — 12/250', ru)
        en = _achievements_text(view, 'en')
        self.assertIn('🏅 Achievements: 1 of 2', en)
        self.assertIn('Season opener', en)
        self.assertIn('12/250', en)
        empty = _achievements_text({'achievements': []}, 'ru')
        self.assertIn('Пока нет достижений', empty)


if __name__ == '__main__':  # pragma: no cover
    unittest.main()
