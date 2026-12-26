"""Scheduled RAID leaderboard entries, period consistency and Beer challenges."""
import asyncio
from datetime import datetime, timedelta, timezone
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from unittest import IsolatedAsyncioTestCase, TestCase
from unittest.mock import AsyncMock, patch

os.environ.setdefault('MONGO_URI', 'mongodb://localhost:27017')
os.environ.setdefault('TELEGRAM_TOKEN', '123456:TESTTOKEN_RAID')

from aiohttp import web
from aiohttp.test_utils import AioHTTPTestCase
from pymongo.errors import BulkWriteError

import raid_api
import raid_leaderboard_rivals as rivals
from tests.test_raid_api import TEST_BOT_TOKEN, build_init_data, make_fake_db


MONDAY = datetime(2026, 12, 7, tzinfo=timezone.utc)
MONDAY_MS = int(MONDAY.timestamp() * 1000)
DAY = rivals.DAY_MS


async def indexes(db):
    await db.raid_runs.create_index([('tg_id', 1), ('history_id', 1)], unique=True)
    await db.raid_challenges.create_index(
        [('challenger_tg_id', 1), ('target_tg_id', 1), ('target_history_id', 1)], unique=True,
    )


class RecordedFixtureTests(TestCase):
    def test_v1_schedule_and_fixture_data_are_immutable(self):
        # After deployment, changing v1 in place could make two processes
        # materialize different runs for the same persisted challenge ID.
        def digest(value):
            encoded = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode('utf-8')
            return hashlib.sha256(encoded).hexdigest()

        self.assertEqual(digest(json.loads(rivals.FIXTURE_FILE.read_text(encoding='utf-8'))),
                         'e17282aae48c7117ed1b47e0700679af8632f50ef852ecbdaf769222667e9505')
        plans = [[rivals.planned_runs(day, category) for category in range(6)]
                 for day in (20794, 20795, 20801, 21000)]
        for categories in plans:
            for rows in categories:
                for row in rows:
                    row.pop('display_name')  # Callsigns may change; identities and scores may not.
        self.assertEqual(digest(plans), '0e9d2bca92855961d69caddae21f200d504a0d073ddb4317a146b1e62cf72c50')

    def test_recorded_fixtures_have_sane_per_mode_scores_and_replay_metadata(self):
        pools = rivals.fixture_pools()
        self.assertEqual([len(pool) for pool in pools], [128] * 6)
        all_seeds = set()
        for category, pool in enumerate(pools):
            self.assertEqual({row['class_id'] for row in pool}, set(raid_api.VALID_CLASS_IDS))
            self.assertEqual({row['region'] for row in pool}, set(raid_api.VALID_REGIONS))
            for row in pool:
                self.assertEqual(row['category'], category)
                self.assertEqual(row['difficulty'], category if category < 4 else 1)
                self.assertNotIn(row['seed'], all_seeds)
                all_seeds.add(row['seed'])
                self.assertGreater(row['seed'], 0)
                self.assertGreaterEqual(row['turn'], 25)
                self.assertTrue(row['special_roster'])
                self.assertLessEqual(len(row['special_roster']), raid_api.MAX_SPECIAL_ROSTER)
                self.assertTrue(all(1 <= n <= 32 for n in row['special_roster']))
                self.assertEqual(row['class_config']['classId'], row['class_id'])
                self.assertIn(row['region'], raid_api.VALID_REGIONS)
                if category < 4:
                    expected = (row['xp'] + row['gold'] + row['upgrade'] + row['turn']
                                + 100 * sum(skill['level'] for skill in row['skills']))
                    self.assertEqual(row['score'], expected)
                    self.assertIsNone(row['pretzel'])
                elif category == 4:
                    self.assertEqual(row['score'], (row['xp'] + row['gold'] + row['upgrade']) * (2 if row['won'] else 1))
                    self.assertIsNone(row['pretzel'])
                else:
                    self.assertGreaterEqual(row['score'], 40)
                    stats = row['pretzel']
                    self.assertGreater(stats['scoringChains'], 0)
                    self.assertGreaterEqual(stats['avgTimes10'], 10)
                    self.assertLessEqual(stats['avgTimes10'], stats['maxCross'] * 10)
                validated, error = raid_api.validate_run_payload({**row, 'history_id': 'test-run'})
                self.assertIsNone(error)
                self.assertEqual(validated['score'], row['score'])
                self.assertEqual(validated['special_roster'], row['special_roster'])
        self.assertEqual(len(all_seeds), 768)

    def test_fixtures_are_in_the_server_image_without_game_sources_or_node(self):
        root = Path(__file__).resolve().parent.parent
        dockerignore = (root / '.dockerignore').read_text().splitlines()
        self.assertNotIn('raid_data', [line.strip().rstrip('/') for line in dockerignore])
        self.assertNotIn('raid_data/leaderboard_runs_v1.json', [line.strip() for line in dockerignore])
        with tempfile.TemporaryDirectory() as tmp:
            destination = Path(tmp)
            shutil.copy(root / 'raid_leaderboard_rivals.py', destination)
            shutil.copytree(root / 'raid_data', destination / 'raid_data')
            # No miniapp sources, built HTML or Node is present in this directory.
            env = os.environ.copy()
            env['PYTHONPATH'] = str(destination) + os.pathsep + env.get('PYTHONPATH', '')
            result = subprocess.run(
                [sys.executable, '-c', 'import raid_leaderboard_rivals as r; print(len(r.planned_runs(20800, 1)))'],
                cwd=destination, env=env, text=True, capture_output=True, check=True,
            )
            self.assertGreaterEqual(int(result.stdout.strip()), 10)

    def test_plans_are_stable_unique_and_stay_within_utc_day(self):
        day = MONDAY_MS // DAY
        for category in range(6):
            rows = rivals.planned_runs(day, category)
            self.assertEqual(rows, rivals.planned_runs(day, category))
            self.assertGreaterEqual(len(rows), 10)
            self.assertLessEqual(len(rows), 15)
            self.assertEqual(len({row['tg_id'] for row in rows}), len(rows))
            self.assertEqual(len({row['history_id'] for row in rows}), len(rows))
            self.assertEqual(len({row['seed'] for row in rows}), len(rows))
            times = [row['finished_at'] for row in rows]
            self.assertEqual(times, sorted(times))
            self.assertTrue(all(MONDAY_MS < ts < MONDAY_MS + DAY for ts in times))
            self.assertTrue(all(-10**15 < row['tg_id'] <= rivals.RIVAL_ID_BASE for row in rows))
            self.assertTrue(all(row['display_name'] == rivals.pilot_name(row['tg_id']) and not row['username'] for row in rows))
            self.assertTrue(all(row['display_name'].startswith('Пилот #') and len(row['display_name']) == 11
                                and row['display_name'][-4:].isdigit() for row in rows))
            self.assertEqual(len({row['display_name'] for row in rows}), len(rows))
            # Seven days never repeat a recorded seed in a category.
            week = [row['seed'] for offset in range(7) for row in rivals.planned_runs(day + offset, category)]
            self.assertEqual(len(set(week)), len(week))

    def test_callsigns_are_stable_unique_guest_format_and_only_use_reserved_ids(self):
        self.assertEqual(len(rivals.NAMES), 32)
        self.assertEqual(len(set(rivals.NAMES)), 32)
        self.assertEqual(hashlib.sha256('\n'.join(rivals.NAMES).encode()).hexdigest(),
                         'b62f7b4f3a6abb8352388a39d643201330c3cca385ac8e43531d652e91e83fe3')
        for index, name in enumerate(rivals.NAMES):
            self.assertRegex(name, r'^Пилот #\d{4}$')
            self.assertEqual(rivals.pilot_name(rivals.RIVAL_ID_BASE - index), name)
        for other in (None, True, '1', 0, 42, -1_000_001_111,
                      rivals.RIVAL_ID_BASE + 1, rivals.RIVAL_ID_BASE - len(rivals.NAMES)):
            self.assertIsNone(rivals.pilot_name(other))

    def test_weeks_have_no_repeated_seeds_and_pilots_never_share_a_fixture(self):
        first_day = MONDAY_MS // DAY
        for category in range(6):
            owner_by_seed, weekly_seeds, best = {}, set(), {}
            for day in range(first_day, first_day + 91):
                week = (day + 3) // 7
                for row in rivals.planned_runs(day, category):
                    owner_by_seed.setdefault(row['seed'], row['tg_id'])
                    self.assertEqual(owner_by_seed[row['seed']], row['tg_id'])
                    self.assertNotIn((week, row['seed']), weekly_seeds)
                    weekly_seeds.add((week, row['seed']))
                    prev = best.get(row['tg_id'])
                    if prev is None or row['score'] > prev['score']:
                        best[row['tg_id']] = row
            self.assertEqual(len(best), len(rivals.NAMES))
            self.assertEqual(len({row['seed'] for row in best.values()}), len(best))


class ScheduleAndChallengeTests(IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.db = make_fake_db()
        await indexes(self.db)

    async def test_gradual_mixed_ranking_and_period_rollover(self):
        category = 1
        planned = rivals.planned_runs(MONDAY_MS // DAY, category)
        low, high = min(row['score'] for row in planned), max(row['score'] for row in planned)
        human_score = (low + high) // 2
        human = {
            '_id': 'real-run', 'tg_id': 41, 'history_id': 'human-1', 'display_name': 'Живой пилот',
            'username': '', 'category': category, 'difficulty': category, 'class_id': 'mage',
            'score': human_score, 'turn': 120, 'kills': 70, 'won': False, 'seed': 424242,
            'region': 'air', 'created_at': MONDAY_MS, 'finished_at': MONDAY_MS,
        }
        await self.db.raid_runs.insert_one(human.copy())

        async def materialize(at_ms):
            # fetch_leaderboard_data глотает ошибки материализации (ради
            # живых счетов), поэтому в тесте материализуем явно и с ретраем:
            # иначе транзиентный сбой Mongo выглядит как «не тот» состав
            # доски, а не как ошибка окружения.
            for attempt in range(3):
                try:
                    await rivals.ensure_category_runs(self.db, category, now_ms=at_ms)
                    return
                except Exception:
                    if attempt == 2:
                        raise

        for now in (MONDAY_MS, planned[0]['finished_at'] - 1, planned[0]['finished_at'],
                    MONDAY_MS + DAY // 2, MONDAY_MS + DAY - 1):
            due = [row for row in planned if row['finished_at'] <= now]
            expected = sorted([human, *due], key=lambda row: (-row['score'], row['created_at']))
            await materialize(now)
            boards = [await raid_api.fetch_leaderboard_data(self.db, category, period=period, tg_id=41, now_ms=now)
                      for period in ('day', 'week', 'all')]
            for board in boards:
                self.assertEqual(board['total_players'], len(expected))
                self.assertEqual([(row['tg_id'], row['history_id'], row['score']) for row in board['entries']],
                                 [(row['tg_id'], row['history_id'], row['score']) for row in expected])
                self.assertEqual(board['me']['rank'], 1 + next(i for i, row in enumerate(expected) if row['tg_id'] == 41))
                self.assertTrue(all('synthetic' not in row for row in board['entries']))
                self.assertTrue(all(row['challengeable'] for row in board['entries'] if row['tg_id'] != 41))
        final = boards[0]['entries']
        human_index = next(i for i, row in enumerate(final) if row['tg_id'] == 41)
        self.assertGreater(human_index, 0)
        self.assertLess(human_index, len(final) - 1)
        self.assertEqual(await self.db.raid_runs.find_one({'_id': 'real-run'}), human)

        # Midnight clears only the day. Prior records stay in the same week/all-time tables.
        at_midnight = MONDAY_MS + DAY
        await materialize(at_midnight)
        day_board = await raid_api.fetch_leaderboard_data(self.db, category, period='day', tg_id=41, now_ms=at_midnight)
        self.assertEqual(day_board['entries'], [])
        self.assertIsNone(day_board['me'])
        week_board = await raid_api.fetch_leaderboard_data(self.db, category, period='week', tg_id=41, now_ms=at_midnight)
        all_board = await raid_api.fetch_leaderboard_data(self.db, category, period='all', tg_id=41, now_ms=at_midnight)
        self.assertEqual(week_board['entries'], all_board['entries'])
        self.assertEqual(week_board['entries'], final)

    async def test_old_callsigns_are_fixed_in_ranking_challenges_and_stored_records(self):
        category = 1
        target = rivals.planned_runs(MONDAY_MS // DAY, category)[0]
        target['display_name'] = 'Старый позывной'
        human = {
            '_id': 'human-run', 'tg_id': -1_000_001_111, 'history_id': 'human-1',
            'display_name': 'Живой пилот', 'username': '', 'category': category,
            'score': target['score'] + 10, 'turn': 100, 'seed': 42,
            'created_at': target['created_at'], 'finished_at': target['finished_at'],
        }
        old_challenge = {
            '_id': 'old-challenge', 'target_tg_id': target['tg_id'],
            'target_name': target['display_name'], 'target_history_id': target['history_id'],
            'challenger_tg_id': 999, 'challenger_name': 'Другой пилот',
            'week_key': '2026-W50', 'created_at': target['finished_at'],
        }
        human_challenge = {
            '_id': 'human-challenge', 'target_tg_id': human['tg_id'],
            'target_name': human['display_name'], 'target_history_id': human['history_id'],
            'challenger_tg_id': 999, 'challenger_name': 'Другой пилот',
        }
        await self.db.raid_runs.insert_many([target.copy(), human.copy()])
        await self.db.raid_challenges.insert_many([old_challenge.copy(), human_challenge.copy()])
        expected_name = rivals.pilot_name(target['tg_id'])
        for period in ('day', 'week', 'all'):
            board = await raid_api.fetch_leaderboard_data(
                self.db, category, period=period, tg_id=human['tg_id'], now_ms=target['finished_at'],
            )
            by_id = {row['tg_id']: row for row in board['entries']}
            self.assertEqual(by_id[target['tg_id']]['display_name'], expected_name)
            self.assertEqual(by_id[target['tg_id']]['history_id'], target['history_id'])
            self.assertEqual(by_id[target['tg_id']]['seed'], target['seed'])
            self.assertEqual(by_id[human['tg_id']]['display_name'], human['display_name'])
        # Reading immediately fixes the public name even before storage maintenance.
        self.assertEqual((await self.db.raid_runs.find_one({'_id': target['_id']}))['display_name'], 'Старый позывной')
        user = {'tg_id': 54321, 'display_name': 'Игрок', 'username': 'player'}
        payload = {'target_tg_id': target['tg_id'], 'target_history_id': target['history_id'],
                   'score': target['score'] + 100, 'turn': target['turn']}
        result, error, status = await raid_api.submit_beer_challenge(self.db, user, payload)
        self.assertEqual((error, status), (None, 200))
        self.assertTrue(result['beaten'])
        new_challenge = await self.db.raid_challenges.find_one({'challenger_tg_id': user['tg_id']})
        self.assertEqual(new_challenge['target_name'], expected_name)
        self.assertEqual(new_challenge['seed'], target['seed'])
        self.assertEqual(new_challenge['target_history_id'], target['history_id'])

        # An interrupted maintenance pass cannot stop new scheduled entries.
        with patch.object(self.db.raid_runs, 'update_many', AsyncMock(side_effect=OSError('write failed'))):
            with self.assertLogs('raid_leaderboard_rivals', level='ERROR'):
                await rivals.ensure_all_categories(self.db, now_ms=MONDAY_MS + DAY - 1)
        self.assertGreater(await self.db.raid_runs.count_documents({'category': 0}), 0)
        self.assertEqual((await self.db.raid_runs.find_one({'_id': target['_id']}))['display_name'], 'Старый позывной')
        await rivals.refresh_pilot_names(self.db)
        await rivals.refresh_pilot_names(self.db)  # repeat is harmless
        stored_target = await self.db.raid_runs.find_one({'_id': target['_id']})
        stored_challenge = await self.db.raid_challenges.find_one({'_id': 'old-challenge'})
        self.assertEqual(stored_target, {**target, 'display_name': expected_name})
        self.assertEqual(stored_challenge, {**old_challenge, 'target_name': expected_name})
        self.assertEqual(await self.db.raid_runs.find_one({'_id': 'human-run'}), human)
        self.assertEqual(await self.db.raid_challenges.find_one({'_id': 'human-challenge'}), human_challenge)
        self.assertEqual(await self.db.raid_challenges.find_one({'_id': new_challenge['_id']}), new_challenge)

        # An old process finishing during a rolling deploy is caught next time.
        await self.db.raid_runs.update_one({'_id': target['_id']}, {'$set': {'display_name': 'Старый позывной'}})
        await rivals.refresh_pilot_names(self.db)
        self.assertEqual((await self.db.raid_runs.find_one({'_id': target['_id']}))['display_name'], expected_name)

    async def test_concurrent_initialization_identical_for_visitors_and_hides_future(self):
        other = make_fake_db()
        await indexes(other)
        at = MONDAY_MS + 13 * 60 * 60 * 1000
        await asyncio.gather(*(rivals.ensure_category_runs(self.db, 2, at) for _ in range(8)))
        await rivals.ensure_category_runs(other, 2, at)
        docs_a = await self.db.raid_runs.find({'category': 2}).sort('_id', 1).to_list(length=100)
        docs_b = await other.raid_runs.find({'category': 2}).sort('_id', 1).to_list(length=100)
        self.assertEqual(docs_a, docs_b)
        self.assertEqual(len(docs_a), len({row['_id'] for row in docs_a}))
        self.assertTrue(all(row['finished_at'] <= at for row in docs_a))
        board_a = await raid_api.fetch_leaderboard_data(self.db, 2, period='all', now_ms=at)
        board_b = await raid_api.fetch_leaderboard_data(other, 2, period='all', now_ms=at)
        self.assertEqual(board_a, board_b)
        await rivals.ensure_category_runs(self.db, 2, at + DAY)
        # If a process clock goes backwards, previously inserted future entries
        # must not replace the best run of a participant in the earlier query.
        earlier = await raid_api.fetch_leaderboard_data(self.db, 2, period='all', now_ms=at)
        self.assertEqual(earlier, board_a)

    async def test_outage_catches_up_week_today_and_then_all_missing_days(self):
        category = 3
        await rivals.ensure_category_runs(self.db, category, MONDAY_MS)
        jump = MONDAY_MS + 25 * DAY + DAY // 2
        await rivals.ensure_category_runs(self.db, category, jump)
        state = await self.db.db['raid_leaderboard_schedule'].find_one({'_id': 'v1:3'})
        first_day = MONDAY_MS // DAY
        self.assertEqual(state['started_day'], first_day)
        self.assertEqual(state['completed_through'], first_day + 6)
        today = jump // DAY
        current_monday = today - datetime.fromtimestamp(jump / 1000, timezone.utc).weekday()
        for day in range(current_monday, today + 1):
            expected = [row for row in rivals.planned_runs(day, category) if row['finished_at'] <= jump]
            actual = await self.db.raid_runs.find({'_id': {'$in': [row['_id'] for row in expected]}}).to_list(length=20)
            self.assertEqual(len(actual), len(expected))
        for _ in range(4):
            await rivals.ensure_category_runs(self.db, category, jump)
        state = await self.db.db['raid_leaderboard_schedule'].find_one({'_id': 'v1:3'})
        self.assertEqual(state['completed_through'], today - 1)
        expected_ids = {row['_id'] for day in range(first_day, today + 1)
                        for row in rivals.planned_runs(day, category) if row['finished_at'] <= jump}
        docs = await self.db.raid_runs.find({'category': category}).to_list(length=1000)
        self.assertEqual({row['_id'] for row in docs}, expected_ids)
        self.assertEqual(len(docs), len(expected_ids))

    async def test_real_player_outside_visible_top_still_gets_an_accurate_rank(self):
        category, today = 1, MONDAY_MS
        for offset in range(25):
            today = MONDAY_MS + (offset + 1) * DAY - 1
            await rivals.ensure_category_runs(self.db, category, today)
        await self.db.raid_runs.insert_one({
            'tg_id': 444, 'history_id': 'honest-small-run', 'display_name': 'Новичок', 'category': category,
            'score': 10, 'turn': 10, 'seed': 123, 'created_at': today, 'finished_at': today,
        })
        await self.db.raid_runs.insert_many([
            {'tg_id': 1000 + n, 'history_id': f'human-{n}', 'display_name': f'Пилот {n}', 'category': category,
             'score': 500 + n, 'turn': 10, 'seed': 100 + n, 'created_at': today, 'finished_at': today}
            for n in range(30)
        ])
        board = await raid_api.fetch_leaderboard_data(self.db, category, limit=50, tg_id=444, now_ms=today)
        self.assertEqual(len(board['entries']), 50)
        self.assertGreater(board['total_players'], 50)
        self.assertNotIn(444, [row['tg_id'] for row in board['entries']])
        self.assertEqual(board['me']['rank'], board['total_players'])
        self.assertEqual(board['me']['score'], 10)

    async def test_failed_write_does_not_advance_cursor_and_can_retry(self):
        await rivals.ensure_category_runs(self.db, 1, MONDAY_MS)
        now = MONDAY_MS + 2 * DAY + DAY // 2
        with patch.object(self.db.raid_runs, 'insert_many', AsyncMock(side_effect=OSError('write failed'))):
            with self.assertRaises(OSError):
                await rivals.ensure_category_runs(self.db, 1, now)
        state = await self.db.db['raid_leaderboard_schedule'].find_one({'_id': 'v1:1'})
        self.assertEqual(state['completed_through'], MONDAY_MS // DAY - 1)
        await rivals.ensure_category_runs(self.db, 1, now)
        state = await self.db.db['raid_leaderboard_schedule'].find_one({'_id': 'v1:1'})
        self.assertEqual(state['completed_through'], now // DAY - 1)
        expected_ids = {row['_id'] for day in range(MONDAY_MS // DAY, now // DAY + 1)
                        for row in rivals.planned_runs(day, 1) if row['finished_at'] <= now}
        docs = await self.db.raid_runs.find({'category': 1}).to_list(length=100)
        self.assertEqual({row['_id'] for row in docs}, expected_ids)

    async def test_only_concurrent_duplicate_bulk_errors_are_ignored(self):
        class Cursor:
            async def to_list(self, length):
                return []

        class Collection:
            def __init__(self, code, concern=None):
                self.code, self.concern = code, concern
            def find(self, *args):
                return Cursor()
            async def insert_many(self, *args, **kwargs):
                raise BulkWriteError({'writeErrors': [{'code': self.code}],
                                      'writeConcernErrors': self.concern or [], 'nInserted': 1})

        rows = [{'_id': 'a'}, {'_id': 'b'}]
        self.assertEqual(await rivals._insert_missing(Collection(11000), rows), 1)
        with self.assertRaises(BulkWriteError):
            await rivals._insert_missing(Collection(121), rows)
        with self.assertRaises(BulkWriteError):
            await rivals._insert_missing(Collection(11000, [{'code': 64}]), rows)

    async def test_old_target_win_duplicate_new_record_and_weekly_reward(self):
        category, first_day = 1, MONDAY_MS // DAY
        seen = {}
        pair = None
        for day in range(first_day, first_day + 30):
            for row in rivals.planned_runs(day, category):
                old = seen.get(row['tg_id'])
                if old and row['score'] > old['score']:
                    pair = (old, row)
                    break
                seen.setdefault(row['tg_id'], row)
            if pair:
                break
        self.assertIsNotNone(pair)
        old, newer = pair
        await rivals.ensure_category_runs(self.db, category, old['finished_at'])
        # Another, better run later must not overwrite/remove the challenge target.
        await rivals.ensure_category_runs(self.db, category, newer['finished_at'])
        self.assertEqual(await self.db.raid_runs.find_one({'_id': old['_id']}), old)
        board = await raid_api.fetch_leaderboard_data(self.db, category, period='all', now_ms=newer['finished_at'])
        latest_best = next(row for row in board['entries'] if row['tg_id'] == old['tg_id'])
        self.assertNotEqual(latest_best['history_id'], old['history_id'])
        self.assertGreaterEqual(latest_best['score'], newer['score'])
        user = {'tg_id': 98765, 'display_name': 'Человек', 'username': 'human'}
        at = datetime.fromtimestamp(newer['finished_at'] / 1000, timezone.utc)
        payload = {'target_tg_id': old['tg_id'], 'target_history_id': old['history_id'],
                   'score': old['score'], 'turn': old['turn']}
        loss, error, status = await raid_api.submit_beer_challenge(self.db, user, payload, now_dt=at)
        self.assertIsNone(error)
        self.assertEqual(status, 200)
        self.assertFalse(loss['beaten'])
        payload['score'] += 1
        win, error, status = await raid_api.submit_beer_challenge(self.db, user, payload, now_dt=at)
        self.assertIsNone(error)
        self.assertEqual(status, 200)
        self.assertTrue(win['beaten'])
        self.assertFalse(win['already_beaten'])
        duplicate, _, _ = await raid_api.submit_beer_challenge(self.db, user, payload, now_dt=at)
        self.assertTrue(duplicate['already_beaten'])
        other_payload = {'target_tg_id': newer['tg_id'], 'target_history_id': newer['history_id'],
                         'score': newer['score'] + 2, 'turn': newer['turn']}
        second, error, _ = await raid_api.submit_beer_challenge(self.db, user, other_payload, now_dt=at)
        self.assertIsNone(error)
        self.assertFalse(second['already_beaten'])
        ranking = await raid_api.fetch_beer_leaderboard_data(self.db, now_dt=at, tg_id=user['tg_id'])
        self.assertEqual([(r['tg_id'], r['wins']) for r in ranking['entries']], [(98765, 2)])
        reward = await raid_api.get_user_beer_reward(self.db, user['tg_id'], now_dt=at + timedelta(days=7))
        self.assertEqual((reward['rank'], reward['frame'], reward['wins']), (1, 'beer_gold', 2))
        beaten = await raid_api._load_run_beaten_stats(self.db, [(old['tg_id'], old['history_id'])], user['tg_id'])
        self.assertEqual(beaten[(old['tg_id'], old['history_id'])]['beaten_count'], 1)
        self.assertTrue(beaten[(old['tg_id'], old['history_id'])]['beaten_by_me'])

    async def test_scheduler_runs_all_categories_without_a_viewer(self):
        import app_setup
        import database
        scheduler = app_setup.create_scheduler()
        job = next(job for job in scheduler.get_jobs() if job.func.__name__ == 'update_raid_leaderboard')
        self.assertEqual(job.trigger.interval, timedelta(minutes=15))
        self.assertEqual(job.max_instances, 1)
        self.assertTrue(job.coalesce)
        self.assertIsNotNone(job.next_run_time)
        with patch.object(database, 'db', self.db), patch('raid_leaderboard_rivals.time.time', return_value=(MONDAY_MS + DAY // 2) / 1000):
            await app_setup.update_raid_leaderboard()
        for category in range(6):
            docs = await self.db.raid_runs.find({'category': category}).to_list(length=20)
            expected = [row for row in rivals.planned_runs(MONDAY_MS // DAY, category)
                        if row['finished_at'] <= MONDAY_MS + DAY // 2]
            self.assertEqual({row['_id'] for row in docs}, {row['_id'] for row in expected})

    async def test_broken_fixtures_do_not_hide_real_players(self):
        await self.db.raid_runs.insert_one({
            'tg_id': 9, 'history_id': 'real', 'display_name': 'Реальный', 'category': 1,
            'score': 1800, 'turn': 20, 'finished_at': MONDAY_MS, 'created_at': MONDAY_MS,
        })
        with patch.object(rivals, 'fixture_pools', side_effect=OSError('missing fixture')):
            with self.assertLogs('raid_api', level='ERROR'):
                board = await raid_api.fetch_leaderboard_data(self.db, 1, now_ms=MONDAY_MS + DAY // 2)
        self.assertEqual([(row['tg_id'], row['score']) for row in board['entries']], [(9, 1800)])


class MixedLeaderboardHttpTests(AioHTTPTestCase):
    async def get_application(self):
        self.fake_db = make_fake_db()
        await indexes(self.fake_db)
        app = web.Application()
        raid_api.register_raid_routes(app, db_inst=self.fake_db, bot_token=TEST_BOT_TOKEN)
        return app

    async def test_both_telegram_and_guest_win_against_a_public_entry(self):
        at = (MONDAY_MS + DAY // 2) / 1000
        with patch('raid_api.time.time', return_value=at):
            headers = {'X-Telegram-Init-Data': build_init_data(12345, first_name='Пилот')}
            public = await (await self.client.get('/api/raid/leaderboard?category=1&period=day')).json()
            private = await (await self.client.get('/api/raid/leaderboard?category=1&period=day', headers=headers)).json()
            self.assertEqual(public['entries'], private['entries'])
            self.assertGreater(len(public['entries']), 0)
            target = public['entries'][0]
            self.assertTrue(target['challengeable'])
            self.assertTrue(target['special_roster'])
            self.assertNotIn('synthetic', target)
            stored = await self.fake_db.raid_runs.find_one({'tg_id': target['tg_id'], 'history_id': target['history_id']})
            for field in ('seed', 'region', 'class_config', 'special_roster', 'score'):
                self.assertEqual(target[field], stored[field])
            payload = {'target_tg_id': target['tg_id'], 'target_history_id': target['history_id'],
                       'score': target['score'] + 100, 'turn': target['turn']}
            win = await self.client.post('/api/raid/challenges/submit', headers=headers, json=payload)
            self.assertEqual(win.status, 200)
            self.assertTrue((await win.json())['beaten'])
            duplicate = await (await self.client.post('/api/raid/challenges/submit', headers=headers, json=payload)).json()
            self.assertTrue(duplicate['already_beaten'])
            guest = await (await self.client.post('/api/raid/guest/register', json={})).json()
            guest_id = guest['user']['tg_id']
            self.assertGreater(guest_id, rivals.RIVAL_ID_BASE)
            guest_headers = {'Authorization': f"Bearer {guest['token']}"}
            guest_win = await (await self.client.post('/api/raid/challenges/submit', headers=guest_headers, json=payload)).json()
            self.assertTrue(guest_win['beaten'])
            beer = await (await self.client.get('/api/raid/challenges/leaderboard?week=current', headers=headers)).json()
            self.assertEqual({row['tg_id'] for row in beer['entries']}, {12345, guest_id})
            self.assertTrue(all(row['wins'] == 1 for row in beer['entries']))
            refreshed = await (await self.client.get('/api/raid/leaderboard?category=1&period=day', headers=headers)).json()
            same = next(row for row in refreshed['entries'] if row['history_id'] == target['history_id'])
            self.assertEqual(same['beaten_count'], 2)
            self.assertTrue(same['beaten_by_me'])
            daily = await (await self.client.get('/api/raid/daily/leaderboard?date=2026-12-07')).json()
            self.assertEqual(daily['total_players'], 0)
