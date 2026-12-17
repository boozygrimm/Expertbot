"""«Снежки» — тесты персистенции `snowball.store` на mongomock-motor (Этап B/C-заготовка).

Без реальной MongoDB и без Telegram; проверяют документы, индексы, TTL, участие,
журнал, ключи идемпотентности и сезонную очистку (протокол §5, §10–§12).
"""
from __future__ import annotations

import unittest
from datetime import datetime, timezone

from pymongo.errors import DuplicateKeyError

try:
    from mongomock_motor import AsyncMongoMockClient
except ImportError:  # pragma: no cover - зависимость только для тестов
    AsyncMongoMockClient = None

import snowball
from snowball.store import (
    COMMAND_KEYS,
    JOURNAL,
    PARTICIPANTS,
    PROFILES,
    SnowballStore,
    journal_event,
)

NOW = datetime(2025, 12, 1, 12, 0, 0, tzinfo=timezone.utc).timestamp()


def real_now() -> float:
    """Текущее реальное время: mongomock эмулирует TTL по системным часам,
    поэтому ключи идемпотентности (TTL 24 ч) в тестах живут в «сейчас»."""
    return datetime.now(timezone.utc).timestamp()


@unittest.skipIf(AsyncMongoMockClient is None, 'нужен mongomock-motor для тестов хранилища')
class StoreTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.db = AsyncMongoMockClient().test
        self.store = SnowballStore(self.db)
        await self.store.ensure_indexes()

    # ---- индексы --------------------------------------------------------

    async def test_ensure_indexes_matches_protocol(self):
        profiles = await self.store.profiles.index_information()
        self.assertTrue(profiles['tg_season_unique']['unique'])
        self.assertEqual(profiles['tg_season_unique']['key'],
                         [('tg_id', 1), ('season_id', 1)])
        self.assertEqual(profiles['season_xp_desc']['key'],
                         [('season_id', 1), ('seasonal_xp', -1)])
        self.assertEqual(profiles['season_frozen_until']['key'],
                         [('season_id', 1), ('frozen_until', 1)])
        participants = await self.store.participants.index_information()
        self.assertTrue(participants['tg_chat_season_unique']['unique'])
        self.assertEqual(participants['season_chat_activity']['key'],
                         [('season_id', 1), ('chat_id', 1),
                          ('last_interaction_at', -1)])
        journal = await self.store.journal.index_information()
        self.assertEqual(journal['season_chat_history']['key'],
                         [('season_id', 1), ('chat_id', 1), ('created_at', -1)])
        self.assertEqual(journal['season_caster_target']['key'],
                         [('season_id', 1), ('caster_tg_id', 1), ('target_tg_id', 1)])
        keys = await self.store.command_keys.index_information()
        self.assertTrue(keys['command_key_unique']['unique'])
        self.assertEqual(keys['command_key_ttl']['key'], [('expires_at', 1)])
        self.assertEqual(keys['command_key_ttl']['expireAfterSeconds'], 0)

    async def test_ensure_indexes_is_idempotent(self):
        await self.store.ensure_indexes()
        await self.store.ensure_indexes()
        keys = await self.store.command_keys.index_information()
        self.assertIn('command_key_ttl', keys)

    # ---- профили --------------------------------------------------------

    async def test_insert_get_save_profile_roundtrip(self):
        profile = snowball.create_profile(11, NOW, language='en', username='u',
                                          display_name='U')
        self.assertTrue(await self.store.insert_profile(profile))
        loaded = await self.store.get_profile(11, profile.season_id)
        self.assertIsNotNone(loaded)
        self.assertEqual(loaded.tg_id, 11)
        self.assertEqual(loaded.language, 'en')
        self.assertEqual(loaded.stock, 3)
        self.assertEqual(loaded.season_id, profile.season_id)

        loaded.cooldowns = {22: NOW}
        loaded.frozen_until = NOW + 30
        loaded.effect = {'id': 'sneeze', 'since': NOW, 'until': NOW + 6 * 3600}
        loaded.seen_effects = ['sneeze']
        loaded.energy = 3
        await self.store.save_profile(loaded)
        again = await self.store.get_profile(11, profile.season_id)
        self.assertEqual(again.cooldowns, {22: NOW})  # строковые ключи Mongo → int
        self.assertEqual(again.frozen_until, NOW + 30)
        self.assertEqual(again.effect['id'], 'sneeze')
        self.assertEqual(again.energy, 3)

    async def test_duplicate_profile_is_rejected_by_unique_index(self):
        profile = snowball.create_profile(11, NOW)
        self.assertTrue(await self.store.insert_profile(profile))
        self.assertFalse(await self.store.insert_profile(profile))
        documents = await self.db[PROFILES].find({'tg_id': 11}).to_list(None)
        self.assertEqual(len(documents), 1)

    async def test_same_player_two_seasons_have_separate_profiles(self):
        old = snowball.create_profile(11, NOW - 400 * 86400)
        new = snowball.create_profile(11, NOW)
        self.assertNotEqual(old.season_id, new.season_id)
        self.assertTrue(await self.store.insert_profile(old))
        self.assertTrue(await self.store.insert_profile(new))
        self.assertEqual(len(await self.store.list_season_profiles(new.season_id)), 1)
        self.assertEqual(await self.store.get_language(11), 'ru')
        newest = await self.store.get_latest_profile(11)
        self.assertEqual(newest.season_id, new.season_id)

    async def test_get_language_survives_missing_current_profile(self):
        old = snowball.create_profile(11, NOW - 400 * 86400, language='en')
        await self.store.insert_profile(old)
        self.assertEqual(await self.store.get_language(11), 'en')
        self.assertIsNone(await self.store.get_language(999))

    async def test_set_language_updates_latest_season_profile(self):
        old = snowball.create_profile(11, NOW - 400 * 86400, language='ru')
        new = snowball.create_profile(11, NOW, language='ru')
        await self.store.insert_profile(old)
        await self.store.insert_profile(new)
        self.assertTrue(await self.store.set_language(11, 'en', now=NOW + 5))
        self.assertEqual(await self.store.get_language(11), 'en')
        # Прошлый сезон не трогаем: меняется только последний профиль.
        self.assertEqual((await self.store.get_profile(11, old.season_id)).language, 'ru')
        stored, revision = await self.store.get_profile_with_revision(11, new.season_id)
        self.assertEqual(stored.language, 'en')
        self.assertEqual(revision, 1)  # insert_profile(..., revision=0) → update_one +1

    async def test_set_language_validates_and_supports_user_without_profile(self):
        await self.store.insert_profile(snowball.create_profile(11, NOW))
        self.assertFalse(await self.store.set_language(11, 'de', now=NOW))
        self.assertTrue(await self.store.set_language(999, 'en', now=NOW))
        self.assertEqual(await self.store.get_language(11), 'ru')
        self.assertEqual(await self.store.get_language(999), 'en')

    async def test_list_and_get_profiles(self):
        for tg_id in (1, 2, 3):
            await self.store.insert_profile(snowball.create_profile(tg_id, NOW))
        listed = await self.store.list_season_profiles(snowball.season_id_for(NOW))
        self.assertEqual(sorted(p.tg_id for p in listed), [1, 2, 3])
        fetched = await self.store.get_profiles([1, 3, 42], snowball.season_id_for(NOW))
        self.assertEqual(sorted(p.tg_id for p in fetched), [1, 3])
        self.assertEqual(await self.store.get_profiles([], 2025), [])

    # ---- участие в чате -------------------------------------------------

    async def test_touch_participant_upserts_without_moving_time_back(self):
        season_id = snowball.season_id_for(NOW)
        await self.store.touch_participant(5, -1001, season_id, NOW)
        await self.store.touch_participant(5, -1001, season_id, NOW + 60)
        await self.store.touch_participant(5, -1001, season_id, NOW + 30)  # назад — не двигаем
        records = await self.store.list_participants(-1001, season_id)
        self.assertEqual(len(records), 1)
        self.assertEqual(records[0]['last_interaction_at'], NOW + 60)

    async def test_participants_are_per_chat_and_per_season(self):
        season_id = snowball.season_id_for(NOW)
        await self.store.touch_participant(5, -1001, season_id, NOW)
        await self.store.touch_participant(6, -1001, season_id, NOW + 1)
        await self.store.touch_participant(5, -2002, season_id, NOW + 2)
        await self.store.touch_participant(5, -1001, season_id + 1, NOW + 3)
        ids = await self.store.participant_ids(-1001, season_id)
        self.assertEqual(ids, [6, 5])  # свежие первыми
        self.assertEqual(await self.store.participant_ids(-2002, season_id), [5])
        self.assertEqual(await self.store.participant_ids(-1001, season_id + 1), [5])

    async def test_latest_participant_chat_returns_last_interaction_chat(self):
        season_id = snowball.season_id_for(NOW)
        self.assertIsNone(await self.store.latest_participant_chat(5, season_id))
        await self.store.touch_participant(5, -1001, season_id, NOW)
        await self.store.touch_participant(5, -2002, season_id, NOW + 60)
        await self.store.touch_participant(5, -1001, season_id, NOW + 30)  # назад — не свежее
        await self.store.touch_participant(5, -3003, season_id + 1, NOW + 999)  # чужой сезон
        self.assertEqual(await self.store.latest_participant_chat(5, season_id), -2002)
        self.assertIsNone(await self.store.latest_participant_chat(6, season_id))
        # Нулевой/нечисловой chat_id из битой записи не отдаётся как беседа.
        await self.store.participants.insert_one(
            {'tg_id': 7, 'chat_id': 0, 'season_id': season_id,
             'last_interaction_at': NOW + 1000})
        self.assertIsNone(await self.store.latest_participant_chat(7, season_id))

    async def test_chat_top_uses_only_participants_sorted_by_xp(self):
        season_id = snowball.season_id_for(NOW)
        for tg_id, xp in ((1, 10), (2, 50), (3, 30)):
            profile = snowball.create_profile(tg_id, NOW)
            profile.seasonal_xp = xp
            await self.store.insert_profile(profile)
        # В беседе участвовали 1 и 3; игрок 2 — нет (его в топ не берём).
        await self.store.touch_participant(1, -1001, season_id, NOW)
        await self.store.touch_participant(3, -1001, season_id, NOW)
        top = await self.store.chat_top(-1001, season_id)
        self.assertEqual([p.tg_id for p in top], [3, 1])
        self.assertEqual(await self.store.chat_top(-9999, season_id), [])
        top_limited = await self.store.chat_top(-1001, season_id, limit=1)
        self.assertEqual([p.tg_id for p in top_limited], [3])

    # ---- журнал ---------------------------------------------------------

    async def test_journal_event_fields_and_filters(self):
        event = journal_event(
            season_id=2025, chat_id=-1001, caster_tg_id=1, target_tg_id=2,
            kind='salvo', salvo_size=5, outcomes=['miss', 'miss', 'freeze'],
            strongest_outcome='freeze', effect='sneeze', energy_granted=2,
            energy_reason='effect_new', created_at=NOW)
        self.assertEqual(event['season_id'], 2025)
        self.assertEqual(event['chat_id'], -1001)
        self.assertEqual(event['kind'], 'salvo')
        self.assertEqual(event['salvo_size'], 5)
        self.assertEqual(event['outcomes'], ['miss', 'miss', 'freeze'])
        self.assertEqual(event['strongest_outcome'], 'freeze')
        self.assertEqual(event['effect'], 'sneeze')
        self.assertEqual(event['energy_granted'], 2)
        self.assertEqual(event['energy_reason'], 'effect_new')
        self.assertEqual(event['created_at'], NOW)

        event_id = await self.store.add_journal_event(event)
        self.assertIsNotNone(event_id)
        await self.store.add_journal_event(journal_event(
            season_id=2025, chat_id=None, caster_tg_id=2, target_tg_id=1,
            kind='single', outcomes=['miss'], strongest_outcome='miss',
            created_at=NOW + 10))
        await self.store.add_journal_event(journal_event(
            season_id=2026, chat_id=-1001, caster_tg_id=1, target_tg_id=2,
            kind='single', outcomes=['freeze'], strongest_outcome='freeze',
            created_at=NOW + 20))

        all_2025 = await self.store.list_journal(2025)
        self.assertEqual(len(all_2025), 2)
        self.assertEqual(all_2025[0]['created_at'], NOW + 10)  # свежие первыми
        dm_only = await self.store.list_journal(2025, chat_id=None)
        self.assertEqual(len(dm_only), 1)
        self.assertIsNone(dm_only[0]['chat_id'])
        chat_only = await self.store.list_journal(2025, chat_id=-1001)
        self.assertEqual(len(chat_only), 1)
        self.assertEqual(chat_only[0]['caster_tg_id'], 1)
        by_pair = await self.store.list_journal(2025, caster_tg_id=1, target_tg_id=2)
        self.assertEqual(len(by_pair), 1)
        self.assertEqual(len(await self.store.list_journal(2025, limit=1)), 1)

    # ---- идемпотентность ------------------------------------------------

    async def test_command_key_claim_is_single_use(self):
        now = real_now()
        self.assertTrue(await self.store.claim_command('tg_update:100', now=now,
                                                       caster_tg_id=1, target_tg_id=2))
        self.assertFalse(await self.store.claim_command('tg_update:100', now=now + 1))
        document = await self.store.get_command('tg_update:100')
        self.assertEqual(document['caster_tg_id'], 1)
        self.assertEqual(document['target_tg_id'], 2)
        self.assertFalse(document['done'])
        await self.store.complete_command('tg_update:100', {'ok': True})
        document = await self.store.get_command('tg_update:100')
        self.assertTrue(document['done'])
        self.assertEqual(document['response'], {'ok': True})
        self.assertEqual(document['created_at'], now)
        expires_at = document['expires_at']
        self.assertIsInstance(expires_at, datetime)
        if expires_at.tzinfo is None:  # pymongo по умолчанию отдаёт naive UTC
            expires_at = expires_at.replace(tzinfo=timezone.utc)
        self.assertAlmostEqual(expires_at.timestamp(), now + 86400, delta=0.01)

    async def test_release_command_allows_retry(self):
        now = real_now()
        self.assertTrue(await self.store.claim_command('app:1:craft:self:2025', now=now))
        self.assertFalse(await self.store.claim_command('app:1:craft:self:2025', now=now))
        await self.store.release_command('app:1:craft:self:2025')
        self.assertTrue(await self.store.claim_command('app:1:craft:self:2025', now=now + 1))

    async def test_command_keys_unique_index_enforced_by_db(self):
        now = real_now()
        await self.db[COMMAND_KEYS].insert_one({'command_key': 'dup', 'created_at': now,
                                                'expires_at': datetime.fromtimestamp(
                                                    now + 86400, tz=timezone.utc)})
        with self.assertRaises(DuplicateKeyError):
            await self.db[COMMAND_KEYS].insert_one({'command_key': 'dup', 'created_at': now,
                                                    'expires_at': datetime.fromtimestamp(
                                                        now + 86400, tz=timezone.utc)})

    # ---- сезонная смена ------------------------------------------------

    async def test_purge_seasons_before_removes_only_old_seasons(self):
        old_season = 2024
        current_season = 2025
        for tg_id in (1, 2):
            await self.store.insert_profile(snowball.new_profile(tg_id, old_season, NOW))
            await self.store.insert_profile(snowball.new_profile(tg_id, current_season, NOW))
        await self.store.touch_participant(1, -1001, old_season, NOW)
        await self.store.touch_participant(1, -1001, current_season, NOW)
        await self.store.add_journal_event(journal_event(
            season_id=old_season, caster_tg_id=1, target_tg_id=2, kind='single',
            created_at=NOW))
        await self.store.add_journal_event(journal_event(
            season_id=current_season, caster_tg_id=1, target_tg_id=2, kind='single',
            created_at=NOW))
        result = await self.store.purge_seasons_before(current_season)
        self.assertEqual(result, {'profiles': 2, 'participants': 1, 'journal': 1})
        self.assertEqual(len(await self.store.list_season_profiles(old_season)), 0)
        self.assertEqual(len(await self.store.list_season_profiles(current_season)), 2)
        self.assertEqual(await self.store.participant_ids(-1001, current_season), [1])
        # Повторный вызов идемпотентен и не трогает текущий сезон.
        again = await self.store.purge_seasons_before(current_season)
        self.assertEqual(again, {'profiles': 0, 'participants': 0, 'journal': 0})
        self.assertEqual(len(await self.store.list_journal(current_season)), 1)

    async def test_purge_preserves_all_players_latest_and_explicit_languages(self):
        await self.store.insert_profile(snowball.new_profile(1, 2023, NOW, language='ru'))
        await self.store.insert_profile(snowball.new_profile(1, 2024, NOW, language='en'))
        await self.store.insert_profile(snowball.new_profile(2, 2024, NOW, language='en'))
        await self.store.insert_profile(snowball.new_profile(2, 2025, NOW, language='ru'))
        await self.store.insert_profile(snowball.new_profile(3, 2024, NOW, language='en'))
        await self.store.save_language_preference(3, 'ru', now=NOW)
        await self.store.purge_seasons_before(2025)
        self.assertEqual(await self.store.get_language(1), 'en')
        self.assertEqual(await self.store.get_language(2), 'ru')
        self.assertEqual(await self.store.get_language(3), 'ru')
        await self.store.purge_seasons_before(2026)
        self.assertEqual(await self.store.get_language(1), 'en')
        self.assertEqual(await self.store.get_language(2), 'ru')

    async def test_migration_failure_does_not_delete_profiles(self):
        from unittest.mock import AsyncMock, patch
        await self.store.insert_profile(snowball.new_profile(1, 2024, NOW, language='en'))
        with patch.object(self.store, '_preserve_languages_before_purge',
                          new=AsyncMock(side_effect=RuntimeError('unavailable'))):
            with self.assertRaises(RuntimeError):
                await self.store.purge_seasons_before(2025)
        self.assertIsNotNone(await self.store.get_profile(1, 2024))
        await self.store.purge_seasons_before(2025)
        self.assertEqual(await self.store.get_language(1), 'en')

    async def test_purge_same_season_keeps_everything(self):
        await self.store.insert_profile(snowball.new_profile(1, 2025, NOW))
        result = await self.store.purge_seasons_before(2025)
        self.assertEqual(result, {'profiles': 0, 'participants': 0, 'journal': 0})
        self.assertIsNotNone(await self.store.get_profile(1, 2025))

    # ---- ревизии и CAS --------------------------------------------------

    async def test_profile_revision_and_cas_replace(self):
        profile = snowball.create_profile(11, NOW)
        self.assertTrue(await self.store.insert_profile(profile))
        found = await self.store.get_profile_with_revision(11, profile.season_id)
        self.assertIsNotNone(found)
        loaded, revision = found
        self.assertEqual(revision, 0)
        loaded.stock = 2
        new_revision = await self.store.replace_profile_cas(loaded, revision)
        self.assertEqual(new_revision, 1)
        # Повтор с устаревшей ревизией — конфликт.
        self.assertIsNone(await self.store.replace_profile_cas(loaded, revision))
        fresh, fresh_revision = await self.store.get_profile_with_revision(
            11, profile.season_id)
        self.assertEqual(fresh_revision, 1)
        self.assertEqual(fresh.stock, 2)

    async def test_insert_profile_with_revision(self):
        profile = snowball.create_profile(11, NOW)
        self.assertTrue(await self.store.insert_profile(profile, revision=5))
        _, revision = await self.store.get_profile_with_revision(11, profile.season_id)
        self.assertEqual(revision, 5)
        self.assertFalse(await self.store.insert_profile(profile))

    async def test_profiles_with_revision_and_known_player(self):
        season_id = snowball.season_id_for(NOW)
        await self.store.insert_profile(snowball.create_profile(1, NOW))
        await self.store.touch_participant(2, -1001, season_id, NOW)
        states = await self.store.get_profiles_with_revision([1, 2, 3], season_id)
        self.assertEqual({profile.tg_id for profile, _ in states}, {1})
        self.assertTrue(await self.store.is_known_player(1, season_id))
        self.assertTrue(await self.store.is_known_player(2, season_id))  # участие
        self.assertFalse(await self.store.is_known_player(3, season_id))

    async def test_list_season_profiles_with_revision(self):
        season_id = snowball.season_id_for(NOW)
        await self.store.insert_profile(snowball.create_profile(1, NOW), revision=2)
        states = await self.store.list_season_profiles_with_revision(season_id)
        self.assertEqual([(p.tg_id, rev) for p, rev in states], [(1, 2)])

    async def test_add_journal_events_bulk(self):
        count = await self.store.add_journal_events([
            journal_event(season_id=2025, caster_tg_id=1, target_tg_id=2,
                          kind='mass_chat', created_at=NOW),
            journal_event(season_id=2025, caster_tg_id=1, target_tg_id=3,
                          kind='mass_chat', created_at=NOW),
        ])
        self.assertEqual(count, 2)
        self.assertEqual(len(await self.store.list_journal(2025)), 2)
        self.assertEqual(await self.store.add_journal_events([]), 0)

    # ---- связка ядро + store --------------------------------------------

    async def test_core_result_persists_and_reads_back(self):
        """Ядро меняет профиль — store сохраняет и возвращает то же состояние."""
        caster = snowball.create_profile(1, NOW)
        target = snowball.create_profile(2, NOW)
        await self.store.insert_profile(caster)
        await self.store.insert_profile(target)
        rng = snowball_safe_rng()
        resolution = snowball.resolve_throw(caster, target, snowball.Outcome.FREEZE,
                                            NOW, rng)
        self.assertIs(resolution.outcome, snowball.Outcome.FREEZE)
        await self.store.save_profile(caster)
        await self.store.save_profile(target)
        saved_caster = await self.store.get_profile(1, caster.season_id)
        saved_target = await self.store.get_profile(2, target.season_id)
        self.assertEqual(saved_caster.energy, caster.energy)
        self.assertEqual(saved_caster.cooldowns, caster.cooldowns)
        self.assertEqual(saved_caster.seen_effects, caster.seen_effects)
        self.assertEqual(saved_caster.seasonal_xp, 10)
        self.assertEqual(saved_target.frozen_until, NOW + 30)
        self.assertEqual(saved_target.seasonal_xp, 5)
        self.assertIsNotNone(saved_target.effect)
        self.assertEqual(
            (await self.store.get_profile(1, caster.season_id)).stock, 3)

    # ---- история сообщений: @username и пул «в чат N» (Этап D) ----------

    async def test_find_user_id_by_username_prefers_current_chat_then_profile(self):
        season_id = snowball.season_id_for(NOW)
        await self.store.messages.insert_many([
            {'chat_id': -1, 'user_id': 10, 'username': 'Anya', 'username_lower': 'anya',
             'user_name': 'Аня', 'is_bot': False},
            {'chat_id': -2, 'user_id': 20, 'username': 'anya', 'username_lower': 'anya',
             'user_name': 'Другая Аня', 'is_bot': False},
            {'chat_id': -2, 'user_id': 30, 'username_lower': 'botty', 'is_bot': True},
            {'chat_id': -2, 'user_id': 0, 'username_lower': 'channel'},
        ])
        # Текущая беседа важнее прочих.
        self.assertEqual(await self.store.find_user_id_by_username(
            '@anya', chat_id=-2), 20)
        self.assertEqual(await self.store.find_user_id_by_username(
            'ANYA', chat_id=-1), 10)
        # Без подсказки по беседе — любое последнее упоминание не-бота.
        self.assertIn(await self.store.find_user_id_by_username('anya'), {10, 20})
        # Боты и записи без user_id не находятся.
        self.assertIsNone(await self.store.find_user_id_by_username('botty', chat_id=-2))
        self.assertIsNone(await self.store.find_user_id_by_username('channel'))
        self.assertIsNone(await self.store.find_user_id_by_username(''))
        # Профиль сезона (snowball_profiles.username) — запасной источник.
        profile = snowball.create_profile(42, NOW)
        profile.username = 'Petya'
        await self.store.insert_profile(profile)
        self.assertEqual(await self.store.find_user_id_by_username(
            'petya', chat_id=-9, season_id=season_id), 42)

    async def test_chat_message_users_returns_unique_recent_non_bots(self):
        await self.store.messages.insert_many([
            {'chat_id': -5, 'user_id': 1, 'user_name': 'Аня', 'username': 'anya',
             'is_bot': False, 'createdAt': datetime(2025, 12, 1, 12, 0, 3, tzinfo=timezone.utc)},
            {'chat_id': -5, 'user_id': 2, 'user_name': 'Борис', 'is_bot': False,
             'createdAt': datetime(2025, 12, 1, 12, 0, 2, tzinfo=timezone.utc)},
            {'chat_id': -5, 'user_id': 1, 'user_name': 'Аня', 'is_bot': False,
             'createdAt': datetime(2025, 12, 1, 12, 0, 1, tzinfo=timezone.utc)},
            {'chat_id': -5, 'user_id': 9, 'user_name': 'Бот', 'is_bot': True,
             'createdAt': datetime(2025, 12, 1, 12, 0, 4, tzinfo=timezone.utc)},
            {'chat_id': -5, 'user_id': 0, 'user_name': 'Канал',
             'createdAt': datetime(2025, 12, 1, 12, 0, 5, tzinfo=timezone.utc)},
            {'chat_id': -6, 'user_id': 7, 'user_name': 'Чужой', 'is_bot': False,
             'createdAt': datetime(2025, 12, 1, 12, 0, 5, tzinfo=timezone.utc)},
            {'chat_id': -5, 'user_name': 'Старое сообщение без user_id'},
        ])
        users = await self.store.chat_message_users(-5)
        self.assertEqual([user['user_id'] for user in users], [1, 2])
        self.assertEqual(users[0]['display_name'], 'Аня')
        self.assertEqual(users[0]['username'], 'anya')
        self.assertIsNone(users[1]['username'])

    async def test_fortress_visibility_roundtrip_and_revision_bump(self):
        season_id = snowball.season_id_for(NOW)
        self.assertIsNone(await self.store.get_fortress_visible(1, season_id))
        self.assertFalse(await self.store.set_fortress_visible(1, season_id, False, now=NOW))
        profile = snowball.create_profile(1, NOW)
        await self.store.insert_profile(profile)
        self.assertTrue(await self.store.get_fortress_visible(1, season_id))
        self.assertTrue(await self.store.set_fortress_visible(1, season_id, False, now=NOW))
        self.assertFalse(await self.store.get_fortress_visible(1, season_id))
        stored = await self.store.get_profile_with_revision(1, season_id)
        self.assertEqual(stored[1], 1)  # ревизия увеличена атомарным update_one

    async def test_store_unwraps_database_wrapper(self):
        """`SnowballStore` принимает и обёртку `database.Database` (поле `.db`)."""
        class Wrapper:
            def __init__(self, inner):
                self.db = inner

        wrapped = SnowballStore(Wrapper(AsyncMongoMockClient().wrapped))
        await wrapped.ensure_indexes()
        profile = snowball.create_profile(5, NOW)
        self.assertTrue(await wrapped.insert_profile(profile))
        self.assertEqual((await wrapped.get_profile(5, profile.season_id)).tg_id, 5)


def snowball_safe_rng():
    """RNG, всегда дающий «Замёрз» и первый эффект реестра (детерминированно)."""
    import random

    class _Fixed(random.Random):
        def random(self):
            return 0.0

    return _Fixed(0)


if __name__ == '__main__':
    unittest.main()
