"""Owner RAID metrics use real profiles and saved results, never rival fixtures."""
import os
import time
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

os.environ.setdefault('MONGO_URI', 'mongodb://localhost:27017')
os.environ.setdefault('TELEGRAM_TOKEN', '123456:TESTTOKEN_RAID')

import pytest
from mongomock_motor import AsyncMongoMockClient

from database import Database
from handlers import owner_control_panel as panel
import raid_api
import raid_daily_rivals as daily
import raid_leaderboard_rivals as rivals
from raid_player_stats import PlayerCounts, get_raid_player_stats


DAY = rivals.DAY_MS
NOW = 20_000 * DAY + DAY // 2
GUEST = -1_000_000_000
OTHER_GUEST = -9_999_999_998


def database_with_raid_collections():
    mongo = AsyncMongoMockClient().test
    return SimpleNamespace(
        db=mongo,
        settings=mongo.settings,
        raid_profiles=mongo.raid_profiles,
        raid_runs=mongo.raid_runs,
        raid_daily_runs=mongo.raid_daily_runs,
        raid_challenges=mongo.raid_challenges,
        raid_app_sessions=mongo.raid_app_sessions,
    )


def callbacks(markup):
    return {button.callback_data for row in markup.inline_keyboard for button in row}


@pytest.mark.asyncio
async def test_empty_stats_and_mixed_results_are_distinct_bounded_and_exclude_rivals():
    db = database_with_raid_collections()
    empty = await get_raid_player_stats(db.db, now_ms=NOW)
    assert empty.measured_at_ms == NOW
    assert empty.profiles == empty.active_24h == empty.active_7d == empty.active_30d == PlayerCounts()

    await db.raid_profiles.insert_many([
        {'_id': 101}, {'_id': 102}, {'_id': 5_000_000_000},
        {'_id': GUEST}, {'_id': OTHER_GUEST},
        {'_id': 999_999, '_raid_reset': True}, {'_id': GUEST - 9, '_raid_closed': True},
        {'_id': rivals.RIVAL_ID_BASE},  # Daily reward profiles have no marker.
        {'_id': rivals.RIVAL_ID_BASE - 1, 'synthetic': True},
        {'_id': 99_001, 'synthetic': True}, {'_id': GUEST - 2, 'synthetic': True},
        {'_id': 0}, {'_id': True}, {'_id': 102.5}, {'_id': 'not-a-player'},
    ])
    # A session by itself is not a saved cloud profile.
    await db.raid_app_sessions.insert_one({'_id': 'session', 'tg_id': GUEST - 3, 'is_guest': True})
    await db.raid_runs.insert_many([
        {'tg_id': 101, 'finished_at': NOW - 100},
        {'tg_id': 101, 'finished_at': NOW - 3 * DAY},  # One ID, multiple runs.
        {'tg_id': GUEST, 'display_name': rivals.NAMES[0], 'finished_at': NOW - DAY // 2},
        {'tg_id': 102, 'finished_at': NOW - DAY},  # Inclusive day boundary.
        {'tg_id': 103, 'finished_at': NOW - 7 * DAY},  # Result without a profile.
        {'tg_id': 5_000_000_000, 'finished_at': NOW - 2 * DAY},  # BSON int64 Telegram ID.
        {'tg_id': OTHER_GUEST, 'finished_at': NOW - 30 * DAY},
        {'tg_id': 108, 'finished_at': NOW - DAY - 1},
        {'tg_id': 109, 'finished_at': NOW - 7 * DAY - 1},
        {'tg_id': 110, 'finished_at': NOW - 30 * DAY - 1, 'created_at': NOW},  # Late backfill.
        {'tg_id': 111, 'finished_at': NOW + 1, 'created_at': NOW},  # Future device clock.
        {'tg_id': 112, 'created_at': NOW},  # Do not invent a completion time.
        {'tg_id': [120], 'finished_at': NOW},  # Array values must not become IDs.
        {'tg_id': 101, 'finished_at': [NOW]},  # Nor hide this ID's valid run in $max.
        {'tg_id': rivals.RIVAL_ID_BASE - 500, 'finished_at': NOW},  # Missing marker.
        {'tg_id': 77, 'finished_at': NOW, 'synthetic': True},
        {'tg_id': 0, 'finished_at': NOW},
        {'tg_id': 2.5, 'finished_at': NOW},
        {'tg_id': '113', 'finished_at': NOW},
        {'tg_id': True, 'finished_at': NOW},
    ])
    await db.raid_daily_runs.insert_many([
        {'tg_id': 101, 'finished_at': NOW},  # Also in regular runs.
        {'tg_id': GUEST, 'finished_at': NOW - 2 * DAY},
        {'tg_id': 106, 'finished_at': NOW - 3 * DAY},  # Daily only.
        {'tg_id': rivals.RIVAL_ID_BASE, 'finished_at': NOW},
        {'tg_id': 99_001, 'finished_at': NOW, 'synthetic': True},
    ])
    await db.raid_challenges.insert_many([
        # A human beating an artificial target counts; the target does not.
        {'challenger_tg_id': 104, 'target_tg_id': rivals.RIVAL_ID_BASE, 'created_at': NOW},
        {'challenger_tg_id': GUEST, 'target_tg_id': 777, 'created_at': NOW},
        {'challenger_tg_id': rivals.RIVAL_ID_BASE, 'target_tg_id': 888, 'created_at': NOW},
        {'challenger_tg_id': 99_001, 'created_at': NOW, 'synthetic': True},
        {'challenger_tg_id': 113, 'created_at': NOW + 1},
    ])

    collections = ('raid_profiles', 'raid_runs', 'raid_daily_runs', 'raid_challenges', 'raid_app_sessions')
    before = {name: await db.db[name].find().to_list(length=None) for name in collections}
    stats = await get_raid_player_stats(db.db, now_ms=NOW)
    assert stats.profiles == PlayerCounts(3, 2)
    assert stats.profiles.total == 5
    assert stats.active_24h == PlayerCounts(3, 1)
    assert stats.active_7d == PlayerCounts(7, 1)
    assert stats.active_30d == PlayerCounts(8, 2)
    assert before == {name: await db.db[name].find().to_list(length=None) for name in collections}


@pytest.mark.asyncio
async def test_actual_rival_schedules_and_reward_profiles_never_appear_as_players():
    db = database_with_raid_collections()
    day = NOW // DAY - 1
    await db.raid_runs.insert_many(rivals.planned_runs(day, 1))
    date = daily._day_string(day)
    rows = [
        {'_id': f'fixture:{i}', 'daily_date': date, 'tg_id': slot['tg_id'],
         'finished_at': slot['finished_at'], 'updated_at': slot['finished_at'],
         'score': 100, 'synthetic': True,
         **({'pending_rewards': ['badge_snowflake']} if i == 0 else {})}
        for i, slot in enumerate(daily.planned_slots(day))
    ]
    assert await daily.materialize_day(db, date, NOW, fixture={'rows': rows}) == len(rows)
    reward_profile = await db.raid_profiles.find_one({'_id': rows[0]['tg_id']})
    assert reward_profile and 'synthetic' not in reward_profile

    stats = await get_raid_player_stats(db.db, now_ms=NOW)
    assert stats.profiles == stats.active_24h == stats.active_7d == stats.active_30d == PlayerCounts()


@pytest.mark.asyncio
async def test_isolated_daily_board_counts_real_activity_once_and_not_rivals():
    db = database_with_raid_collections()
    await db.raid_daily_runs.insert_one({'tg_id': 201, 'finished_at': NOW - 2 * DAY})
    await db.db.raid_daily_runs_v2.insert_many([
        {'tg_id': 201, 'finished_at': NOW},
        {'tg_id': GUEST, 'finished_at': NOW},
        {'tg_id': rivals.RIVAL_ID_BASE, 'finished_at': NOW, 'synthetic': True},
    ])
    # A player's separate challenge-keyed results count once across all three
    # versions, while new real players count and simulated opponents do not.
    await db.db.raid_daily_runs_v3.insert_many([
        {'tg_id': 201, 'daily_challenge': '', 'finished_at': NOW},
        {'tg_id': 201, 'daily_challenge': 'fast_boss', 'finished_at': NOW},
        {'tg_id': 202, 'daily_challenge': 'double_boss', 'finished_at': NOW},
        {'tg_id': OTHER_GUEST, 'daily_challenge': '', 'finished_at': NOW},
        {'tg_id': rivals.RIVAL_ID_BASE - 1, 'daily_challenge': 'fast_boss', 'finished_at': NOW, 'synthetic': True},
    ])
    stats = await get_raid_player_stats(db.db, now_ms=NOW)
    assert stats.active_24h == PlayerCounts(2, 2)
    assert stats.active_7d == PlayerCounts(2, 2)


@pytest.mark.asyncio
async def test_daily_activity_only_tracks_the_saved_best_result():
    db = database_with_raid_collections()
    await db.raid_daily_runs.create_index([('daily_date', 1), ('tg_id', 1)], unique=True)
    user = {'tg_id': 201, 'display_name': 'Pilot', 'username': ''}
    old = {'daily_date': '2024-10-04', 'class_id': 'mage', 'score': 500,
           'turn': 50, 'kills': 10, 'won': False, 'finished_at': NOW - 2 * DAY}
    assert (await raid_api.upsert_daily_run(db, user, old, now_ms=NOW - 2 * DAY))[0]
    worse = {**old, 'score': 400, 'finished_at': NOW}
    assert not (await raid_api.upsert_daily_run(db, user, worse, now_ms=NOW))[0]
    stats = await get_raid_player_stats(db.db, now_ms=NOW)
    assert stats.active_24h == PlayerCounts()
    assert stats.active_7d == PlayerCounts(1, 0)

    better = {**old, 'score': 600, 'finished_at': NOW}
    assert (await raid_api.upsert_daily_run(db, user, better, now_ms=NOW))[0]
    stats = await get_raid_player_stats(db.db, now_ms=NOW)
    assert stats.active_24h == stats.active_7d == PlayerCounts(1, 0)


@pytest.mark.asyncio
async def test_beer_activity_counts_only_first_saved_victory_by_challenger():
    db = database_with_raid_collections()
    await db.raid_runs.insert_one({
        'tg_id': rivals.RIVAL_ID_BASE, 'history_id': 'rival-run', 'display_name': 'Rival',
        'category': 1, 'class_id': 'mage', 'seed': 123, 'score': 1000, 'turn': 50,
        'finished_at': NOW, 'synthetic': True,
    })
    user = {'tg_id': 202, 'display_name': 'Pilot', 'username': ''}
    payload = {'target_tg_id': rivals.RIVAL_ID_BASE, 'target_history_id': 'rival-run',
               'score': 900, 'turn': 30}
    response, error, status = await raid_api.submit_beer_challenge(db, user, payload, now_ms=NOW)
    assert (error, status, response['beaten']) == (None, 200, False)
    assert await db.raid_challenges.count_documents({}) == 0

    payload['score'] = 1500
    response, error, status = await raid_api.submit_beer_challenge(db, user, payload, now_ms=NOW - 2 * DAY)
    assert (error, status, response['beaten'], response['already_beaten']) == (None, 200, True, False)
    response, error, status = await raid_api.submit_beer_challenge(db, user, payload, now_ms=NOW)
    assert (error, status, response['already_beaten']) == (None, 200, True)
    stats = await get_raid_player_stats(db.db, now_ms=NOW)
    assert stats.profiles == stats.active_24h == PlayerCounts()
    assert stats.active_7d == PlayerCounts(1, 0)


@pytest.mark.asyncio
async def test_guest_merge_and_reset_are_reflected_without_duplicates():
    db = database_with_raid_collections()
    await db.raid_runs.create_index([('tg_id', 1), ('history_id', 1)], unique=True)
    session = await raid_api.create_guest_session(db)
    guest = session['user']
    target = {'tg_id': 303, 'display_name': 'Linked', 'username': 'linked'}
    now = int(time.time() * 1000)
    for user in (guest, target):
        profile = raid_api.merge_raid_profile(None, {}, user, now_ms=now)
        await db.raid_profiles.insert_one(profile)
        run, error = raid_api.validate_run_payload({
            'history_id': 'shared-run', 'category': 1, 'class_id': 'mage', 'difficulty': 1,
            'score': 500, 'turn': 50, 'finished_at': now,
        })
        assert error is None
        assert (await raid_api.upsert_raid_run(db, user, run, now_ms=now))[0]

    before = await get_raid_player_stats(db.db, now_ms=now)
    assert before.profiles == before.active_24h == PlayerCounts(1, 1)
    assert (await raid_api.merge_guest_into_user(db, target, session['token']))['ok']
    after = await get_raid_player_stats(db.db, now_ms=now)
    assert after.profiles == after.active_24h == PlayerCounts(1, 0)
    await raid_api.reset_user_profile(db, target)
    reset = await get_raid_player_stats(db.db, now_ms=now)
    assert reset.profiles == reset.active_24h == reset.active_30d == PlayerCounts()


@pytest.mark.asyncio
async def test_partial_database_failure_propagates_instead_of_returning_incomplete_totals():
    mongo = AsyncMongoMockClient().test
    collections = {name: mongo[name] for name in (
        'raid_profiles', 'raid_runs', 'raid_daily_runs', 'raid_challenges',
    )}
    await collections['raid_runs'].insert_one({'tg_id': 1, 'finished_at': NOW})
    with patch.object(collections['raid_daily_runs'], 'aggregate', side_effect=OSError('unavailable')):
        with pytest.raises(OSError, match='unavailable'):
            await get_raid_player_stats(collections, now_ms=NOW)


def database_for_setup(mongo):
    db = Database.__new__(Database)
    db.db = mongo
    for name in ('messages', 'personas', 'settings', 'ex_response_choices', 'auth_chats',
                 'raid_runs', 'raid_daily_runs', 'raid_daily_runs_v2', 'raid_daily_runs_v3', 'raid_challenges', 'raid_auth_nonces', 'raid_app_sessions'):
        setattr(db, name, mongo[name])
    return db


@pytest.mark.asyncio
async def test_stats_indexes_exist_and_failure_does_not_skip_other_indexes(caplog):
    mongo = AsyncMongoMockClient().test
    db = database_for_setup(mongo)
    original = db.raid_runs.create_index

    async def maybe_fail(keys, *args, **kwargs):
        if keys == [('finished_at', 1), ('tg_id', 1)]:
            raise OSError('private database details')
        return await original(keys, *args, **kwargs)

    with patch.object(db.raid_runs, 'create_index', side_effect=maybe_fail):
        await db.setup()
    assert 'private database details' not in caplog.text
    assert 'индекс статистики RAID' in caplog.text
    assert (await db.raid_runs.index_information())['tg_id_1_history_id_1']['unique']
    assert 'expires_at_1' in await db.raid_app_sessions.index_information()
    assert 'finished_at_1_tg_id_1' in await db.raid_daily_runs.index_information()
    assert 'finished_at_1_tg_id_1' in await db.raid_daily_runs_v2.index_information()
    assert (await db.raid_daily_runs_v2.index_information())['daily_date_1_tg_id_1']['unique']
    assert 'finished_at_1_tg_id_1' in await db.raid_daily_runs_v3.index_information()
    assert (await db.raid_daily_runs_v3.index_information())['daily_date_1_daily_challenge_1_tg_id_1']['unique']
    assert 'daily_date_1_daily_challenge_1_score_-1_updated_at_1' in await db.raid_daily_runs_v3.index_information()
    assert 'created_at_1_challenger_tg_id_1' in await db.raid_challenges.index_information()
    await db.setup()
    assert 'finished_at_1_tg_id_1' in await db.raid_runs.index_information()


@pytest.mark.asyncio
async def test_owner_button_opens_refreshes_navigates_and_clears_input():
    db = database_with_raid_collections()
    await db.raid_profiles.insert_many([{'_id': 1}, {'_id': GUEST}])
    now = int(time.time() * 1000)
    await db.raid_runs.insert_one({'tg_id': 1, 'finished_at': now})
    message = SimpleNamespace(chat=SimpleNamespace(type='private', id=panel.ADMIN_ID),
                              edit_text=AsyncMock(), delete=AsyncMock())
    callback = SimpleNamespace(from_user=SimpleNamespace(id=panel.ADMIN_ID), message=message,
                               data='owner_panel:raid_stats', answer=AsyncMock())
    state = SimpleNamespace(clear=AsyncMock(), get_data=AsyncMock(return_value={}))
    with patch.object(panel, 'db', db):
        home, markup = await panel.home_content()
        assert 'Статистика RAID' in home
        assert 'owner_panel:raid_stats' in callbacks(markup)
        await panel.control_action(callback, state)
        text = message.edit_text.await_args.args[0]
        markup = message.edit_text.await_args.kwargs['reply_markup']
        assert 'Пульт › Статистика RAID' in text
        assert len(text.encode('utf-16-le')) // 2 <= 4096
        assert 'Облачные профили · 2' in text
        assert 'За 24 часа · 1 (Telegram 1, гости 0)' in text
        assert 'За 7 дней · 1' in text and 'За 30 дней · 1' in text
        for explanation in ('не число людей или онлайн', 'Искусственные', 'несинхронизированные',
                            'Контракта дня', 'первый успешный', 'с устройства'):
            assert explanation in text
        assert callbacks(markup) == {'owner_panel:home', 'owner_panel:raid_stats', 'owner_panel:close'}
        state.clear.assert_awaited_once()
        callback.answer.assert_awaited_once_with('Считаю статистику…')

        await db.raid_runs.insert_one({'tg_id': GUEST, 'finished_at': now})
        await panel.control_action(callback, state)  # Refresh reads current data.
        assert 'За 24 часа · 2 (Telegram 1, гости 1)' in message.edit_text.await_args.args[0]
        assert state.clear.await_count == 2
        callback.data = 'owner_panel:home'
        await panel.control_action(callback, state)
        assert 'Пульт владельца' in message.edit_text.await_args.args[0]
        callback.data = 'owner_panel:close'
        await panel.control_action(callback, state)
        message.delete.assert_awaited_once()


@pytest.mark.asyncio
async def test_stats_callback_denies_non_owner_and_non_private_chats_before_any_query():
    state = SimpleNamespace(clear=AsyncMock(), get_data=AsyncMock())
    with patch.object(panel.raid_player_stats, 'get_raid_player_stats', new=AsyncMock()) as get_stats:
        for user_id, chat_type, chat_id, message_present in (
            (panel.ADMIN_ID + 1, 'private', panel.ADMIN_ID, True),
            (panel.ADMIN_ID, 'group', panel.ADMIN_ID, True),
            (panel.ADMIN_ID, 'private', panel.ADMIN_ID + 1, True),
            (None, 'private', panel.ADMIN_ID, True),
            (panel.ADMIN_ID, 'private', panel.ADMIN_ID, False),
        ):
            message = SimpleNamespace(chat=SimpleNamespace(type=chat_type, id=chat_id), edit_text=AsyncMock())
            callback = SimpleNamespace(from_user=SimpleNamespace(id=user_id) if user_id else None,
                                       message=message if message_present else None,
                                       data='owner_panel:raid_stats', answer=AsyncMock())
            await panel.control_action(callback, state)
            callback.answer.assert_awaited_once_with('Пульт доступен только владельцу в личке.', show_alert=True)
            message.edit_text.assert_not_awaited()
        get_stats.assert_not_awaited()
        state.clear.assert_not_awaited()


@pytest.mark.asyncio
async def test_database_error_shows_error_not_zero_stats_or_sensitive_details(caplog):
    db = database_with_raid_collections()
    message = SimpleNamespace(chat=SimpleNamespace(type='private', id=panel.ADMIN_ID), edit_text=AsyncMock())
    callback = SimpleNamespace(from_user=SimpleNamespace(id=panel.ADMIN_ID), message=message,
                               data='owner_panel:raid_stats', answer=AsyncMock())
    async def unavailable(_mongo):
        # The button must be acknowledged before a potentially slow database read.
        callback.answer.assert_awaited_once_with('Считаю статистику…')
        raise OSError('private database details')

    with patch.object(panel, 'db', db), patch.object(
            panel.raid_player_stats, 'get_raid_player_stats', new=AsyncMock(side_effect=unavailable)):
        await panel.control_action(callback)
    callback.answer.assert_awaited_once_with('Считаю статистику…')
    text = message.edit_text.await_args.args[0]
    assert 'Не удалось загрузить данные из базы' in text
    assert 'Облачные профили · 0' not in text
    markup = message.edit_text.await_args.kwargs['reply_markup']
    assert callbacks(markup) == {'owner_panel:home', 'owner_panel:raid_stats', 'owner_panel:close'}
    assert 'private database details' not in caplog.text
