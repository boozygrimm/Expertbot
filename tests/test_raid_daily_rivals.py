"""Daily Contract simulation, scheduled materialization and real-player ranking."""
import asyncio
import calendar
from copy import deepcopy
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from types import SimpleNamespace
from unittest import IsolatedAsyncioTestCase, TestCase, skipUnless
from unittest.mock import patch

os.environ.setdefault('MONGO_URI', 'mongodb://localhost:27017')
os.environ.setdefault('TELEGRAM_TOKEN', '123456:TESTTOKEN_RAID')

from aiohttp import web
from aiohttp.test_utils import AioHTTPTestCase
import quickjs

import raid_api
import raid_daily_rivals as daily
from raid_leaderboard_rivals import DAY_MS, NAMES, RIVAL_ID_BASE, pilot_name
from tests.test_raid_api import TEST_BOT_TOKEN, make_fake_db


DAY = daily._parse_day('2026-12-06')
START = DAY * DAY_MS


def example_fixture(day, score_offset=0, *, legacy=False):
    """Cheap, deterministic stand-in for scheduling/database tests only."""
    date = daily._day_string(day)
    version = 'v2' if daily.daily_rules(date).isolated and not legacy else 'v1'
    rows = []
    for slot in daily.planned_slots(day):
        i = slot['slot']
        row = {
            '_id': f'raid-daily-{version}:{date}:{i:02d}', 'daily_date': date,
            'tg_id': slot['tg_id'], 'display_name': pilot_name(slot['tg_id']), 'username': '',
            'class_id': 'mage', 'score': score_offset + 100 + i * 10,
            'turn': 50, 'kills': 20 + i, 'won': False,
            'finished_at': slot['finished_at'], 'updated_at': slot['finished_at'], 'synthetic': True,
        }
        if i == 0:
            row['pending_rewards'] = ['title_snow_catcher']
        rows.append(row)
    return {'_id': f'{version}:{date}', 'contract': {'date': date, 'classId': 'mage'}, 'rows': rows}


async def add_daily_index(db):
    for collection in (db.raid_daily_runs, db.db['raid_daily_runs_v2']):
        await collection.create_index([('daily_date', 1), ('tg_id', 1)], unique=True)


class DailySimulationTests(TestCase):
    def test_plans_have_15_to_30_unique_stable_pilots_distributed_in_each_utc_day(self):
        counts, seen_pilots = set(), set()
        for day in range(DAY, DAY + 730):
            slots = daily.planned_slots(day)
            self.assertEqual(slots, daily.planned_slots(day))
            self.assertGreaterEqual(len(slots), 15)
            self.assertLessEqual(len(slots), 30)
            counts.add(len(slots))
            self.assertEqual(len({row['tg_id'] for row in slots}), len(slots))
            self.assertEqual([row['slot'] for row in slots], list(range(len(slots))))
            times = [row['finished_at'] for row in slots]
            self.assertEqual(times, sorted(times))
            self.assertEqual(len(times), len(set(times)))
            self.assertTrue(all(day * DAY_MS < t < (day + 1) * DAY_MS for t in times))
            self.assertTrue(all(pilot_name(row['tg_id']) for row in slots))
            seen_pilots.update(row['tg_id'] for row in slots)
        self.assertEqual((min(counts), max(counts)), (15, 30))
        self.assertEqual(seen_pilots, {RIVAL_ID_BASE - i for i in range(len(NAMES))})
        self.assertIsNone(daily._parse_day('2027-02-30'))
        self.assertIsNone(daily._parse_day('2027-2-3'))

    def test_active_pack_is_loaded_first_even_after_sixteen_months(self):
        # Missing inactive packs are harmless; the active one must be present
        # and must win over manifest placeholders within the client's limit.
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            months = []
            for i in range(18):
                year, month0 = divmod(2027 * 12 + i, 12)
                month = month0 + 1
                key = f'{year:04d}-{month:02d}'
                start, end = f'{key}-01', f'{key}-{calendar.monthrange(year, month)[1]:02d}'
                months.append({'id': key, 'from': start, 'to': end, 'pack': f'{key}.json'})
            active = months[-1]
            pack = {
                **active, 'season': 'winter',
                'rewards': [{'day': n, 'id': 'badge_snowflake', 'kind': 'badge'} for n in range(1, 26)],
                'starDays': [{'day': 5, 'challenge': 'double_boss', 'stars': 2}],
            }
            (root / 'manifest-v2.json').write_text(json.dumps({'months': months}), encoding='utf-8')
            (root / active['pack']).write_text(json.dumps(pack), encoding='utf-8')
            date = active['from'][:-2] + '05'
            try:
                with patch.object(daily, 'PACK_DIR', root):
                    daily._pack_cache.cache_clear()
                    cache = daily._pack_cache(date)
                    self.assertEqual(list(cache['packs']), [active['id']])
                    context = quickjs.Context()
                    context.eval(daily._simulation_source())
                    contract = json.loads(context.eval(
                        'simStorage.set("raid:adventPack:v3", JSON.stringify('
                        + json.dumps(cache) + ')); window.RAID._loadCachedAdventPacks();'
                        + f'JSON.stringify(window.RAID.getDailyContract({json.dumps(date)}));'
                    ))
                    self.assertEqual(contract['dayNum'], 5)
                    self.assertEqual(contract['starChallenge'], 'double_boss')
                    self.assertEqual(contract['targetTurn'], 30)
                    (root / active['pack']).write_text('{broken', encoding='utf-8')
                    daily._pack_cache.cache_clear()
                    with self.assertRaises((ValueError, json.JSONDecodeError)):
                        daily._pack_cache(date)
            finally:
                daily._pack_cache.cache_clear()

    @skipUnless(shutil.which('node'), 'Node is needed only for the independent browser-runtime comparison')
    def test_completed_real_games_match_node_for_builtin_and_monthly_contracts(self):
        cases = [
            # date, choice salt, seed, mech, region, challenge, expected earned cosmetic
            ('2026-12-06', 0, 2392341411, 'ranger', 'air', 'fast_boss', ['title_snow_catcher']),
            ('2026-12-06', 1, 2392341411, 'ranger', 'air', 'fast_boss', []),
            ('2026-12-10', 123, 244659084, 'raider', 'earth', '', ['title_garland_keeper']),
            ('2026-12-11', 123, 261436703, 'warrior', 'water', '', []),
            ('2026-12-20', 123, 2694632743, 'raider', 'fire', 'fast_boss', []),
            ('2027-01-24', 1, 2331995004, 'mage', 'air', 'double_boss', ['badge_blizzard_crown']),
            # The first special is Golden here: old quickjs had a Set hashing
            # bug and ended this run on a different turn than the browser.
            ('2027-01-24', 123, 2331995004, 'mage', 'air', 'double_boss', []),
            ('2027-02-25', 123, 3105663996, 'rogue', 'air', 'fast_double_boss', []),
            ('2027-03-10', 123, 2921169437, 'raider', 'air', '', []),
        ]
        source = daily._simulation_source()
        for date, salt, seed, mech, region, challenge, rewards in cases:
            with self.subTest(date=date, salt=salt):
                result = daily._play_one(date, salt)
                call = (f'simulateDaily({json.dumps(date)}, {salt}, '
                        + json.dumps(daily._pack_cache(date), ensure_ascii=True) + ')')
                proc = subprocess.run(['node'], input=source + f'\nconsole.log({call});\n',
                                      text=True, capture_output=True, check=True, timeout=45)
                browser_result = json.loads(proc.stdout)
                # Both runtimes simulate on the contract date, regardless of
                # the scheduler host's clock; this includes isToday.
                self.assertTrue(result['contract']['isToday'])
                self.assertEqual(result, browser_result)
                contract = result['contract']
                self.assertEqual((contract['seed'], contract['classId'], contract['region'], contract['starChallenge']),
                                 (seed, mech, region, challenge))
                self.assertEqual(result['rewards'], rewards)
                if date == '2027-01-24' and salt == 123:
                    self.assertEqual((result['score'], result['turn']), (124, 21))
                self.assertEqual(result['score'], sum(result[k] // 4 for k in ('xp', 'gold', 'upgrade'))
                                 * (2 if result['won'] else 1))

    @skipUnless(shutil.which('node'), 'Node is needed for the independent browser-runtime comparison')
    def test_spring_and_expanded_winter_star_contracts_match_the_shipped_game(self):
        cases = [
            ('2026-12-09', 'double_boss'),
            ('2027-01-15', 'double_boss'),
            ('2027-02-21', 'fast_double_boss'),
            ('2027-03-09', 'double_boss'),
            ('2027-04-21', 'fast_double_boss'),
            ('2027-05-25', 'fast_double_boss'),
        ]
        source = daily._simulation_source()
        for date, challenge in cases:
            with self.subTest(date=date):
                result = daily._play_one(date, 123)
                cache = daily._pack_cache(date)
                call = (f'simulateDaily({json.dumps(date)}, 123, '
                        + json.dumps(cache, ensure_ascii=True) + ')')
                proc = subprocess.run(['node'], input=source + f'\nconsole.log({call});\n',
                                      text=True, capture_output=True, check=True, timeout=45)
                self.assertEqual(result, json.loads(proc.stdout), 'server and browser play the same game')
                self.assertEqual(result['contract']['starChallenge'], challenge)
                self.assertEqual(result['contract']['targetTurn'], 30)
                self.assertEqual(result['contract']['dayNum'], int(date[-2:]))
                if date[:7] in cache['packs']:
                    reward = cache['packs'][date[:7]]['rewards'][int(date[-2:]) - 1]
                    if reward['kind'] in ('badge', 'title') and (result['won'] or result['turn'] >= 30):
                        self.assertEqual(result['rewards'], [reward['id']])
                    else:
                        self.assertEqual(result['rewards'], [])

    def test_daily_rule_router_matches_the_shipped_contract_for_every_advent_day(self):
        for month in ('2026-12', '2027-01', '2027-02', '2027-03', '2027-04', '2027-05'):
            cache = daily._pack_cache(f'{month}-15')
            context = quickjs.Context()
            context.eval(daily._simulation_source())
            context.eval('simStorage.set("raid:adventPack:v3", JSON.stringify('
                         + json.dumps(cache) + ')); window.RAID._loadCachedAdventPacks();')
            for day in range(1, 26):
                date = f'{month}-{day:02d}'
                with self.subTest(date=date):
                    client = json.loads(context.eval(f'JSON.stringify(window.RAID.getDailyContract({json.dumps(date)}))'))
                    rules = daily.daily_rules(date)
                    self.assertEqual((rules.current.day_num, rules.current.challenge),
                                     (client['dayNum'], client['starChallenge']))
                    self.assertEqual(raid_api._submission_daily_rules(date, rules.current.challenge), 'current')
                    for old_challenge in rules.legacy_challenges:
                        if old_challenge != rules.current.challenge:
                            self.assertTrue(rules.isolated)
                            self.assertEqual(raid_api._submission_daily_rules(date, old_challenge), 'legacy')
        # An old client with no downloaded January manifest plays a normal
        # contract even when its complete pack would have made it a star day.
        self.assertTrue(daily.daily_rules('2027-01-23').isolated)
        self.assertEqual(raid_api._submission_daily_rules('2027-01-23', ''), 'legacy')
        self.assertEqual(raid_api._submission_daily_rules('2027-01-23', 'fast_boss'), 'current')

    def test_legacy_partial_manifests_never_share_different_boss_rules(self):
        # Golden #135 results: when the January/February manifest is cached but
        # the pack is missing, the shipped game uses December's 6/13/20 fallback.
        # The current game plays an ordinary battle on the latter two dates.
        for month in ('2027-01', '2027-02'):
            for day in (13, 20):
                date = f'{month}-{day:02d}'
                with self.subTest(date=date):
                    rules = daily.daily_rules(date)
                    self.assertEqual(rules.current.challenge, '')
                    self.assertEqual(rules.legacy.challenge, '')  # fully loaded old pack
                    self.assertEqual(rules.legacy_challenges, frozenset({'', 'fast_boss'}))
                    self.assertTrue(rules.isolated)
                    self.assertEqual(raid_api._submission_daily_rules(date, 'fast_boss'), 'legacy')
                    self.assertEqual(raid_api._submission_daily_rules(date, ''), 'current')
        # A previously cached newer-month index can expose the same old-client
        # fallback; do not assume that frozen public manifests erased caches.
        self.assertTrue(daily.daily_rules('2027-03-13').isolated)
        self.assertEqual(raid_api._submission_daily_rules('2027-03-13', 'fast_boss'), 'legacy')
        for date in ('2026-12-06', '2026-12-10', '2027-01-14', '2027-03-10', '2027-03-26'):
            with self.subTest(date=date):
                self.assertFalse(daily.daily_rules(date).isolated)

    def test_legacy_rival_games_match_the_previous_shipped_engine(self):
        # Pinned against #135's standalone HTML and its original winter packs,
        # using the same legal choices and salt, not a fabricated score model.
        cases = [
            ('2026-12-09', 9, '', 162, 33, 42),
            ('2027-01-15', 15, '', 286, 61, 71),
            ('2027-01-23', 23, 'fast_boss', 211, 31, 42),
            ('2027-02-21', 21, '', 248, 55, 62),
            ('2027-03-09', None, '', 236, 38, 58),
            ('2027-05-25', None, '', 182, 30, 37),
        ]
        for date, day_num, challenge, score, turn, kills in cases:
            with self.subTest(date=date):
                result = daily._play_one(date, 123, legacy=True)
                self.assertEqual((result['contract']['dayNum'], result['contract']['starChallenge'],
                                  result['score'], result['turn'], result['kills']),
                                 (day_num, challenge, score, turn, kills))
                self.assertEqual(result['contract']['targetTurn'], 30 if challenge else 50)

    def test_separate_rival_fixtures_play_both_rules_with_the_same_seed(self):
        day = daily._parse_day('2026-12-09')
        with patch.object(daily, 'planned_slots', return_value=daily.planned_slots(day)[:1]):
            old = daily._generate_fixture(day, legacy=True)
            current = daily._generate_fixture(day)
        self.assertEqual((old['_id'], current['_id']), ('v1:2026-12-09', 'v2:2026-12-09'))
        self.assertEqual(old['contract']['starChallenge'], '')
        self.assertEqual(current['contract']['starChallenge'], 'double_boss')
        for key in ('seed', 'classId', 'region'):
            self.assertEqual(old['contract'][key], current['contract'][key])
        self.assertEqual(old['rows'][0]['tg_id'], current['rows'][0]['tg_id'])
        self.assertNotEqual(old['simulation_sha256'], current['simulation_sha256'])

    def test_historical_simulations_use_contract_dates_across_transition_and_leap_day(self):
        # Those dates are after window 25. A simulated pilot does not magically
        # catch up earlier windows or earn a souvenir without actually choosing.
        for date in ('2027-02-26', '2027-02-28', '2027-03-26', '2027-05-31', '2028-02-29'):
            with self.subTest(date=date):
                result = daily._play_one(date, 123)
                self.assertEqual(result['contract']['date'], date)
                self.assertTrue(result['contract']['isToday'])
                self.assertIsNone(result['contract']['dayNum'])
                self.assertEqual(result['rewards'], [])

    def test_simulator_stops_if_numeric_set_or_map_keys_misbehave(self):
        # A previous QuickJS wheel silently changed Golden enemies' countdowns.
        # Even if such an engine is installed accidentally, never publish runs.
        for collection, method, failure in (('Set', 'has', 'false'), ('Map', 'get', 'undefined')):
            with self.subTest(collection=collection):
                context = quickjs.Context()
                context.eval(f'''const Native = {collection};
                    globalThis.{collection} = class extends Native {{
                      {method}(key) {{ return key === 3 ? {failure} : super.{method}(key); }}
                    }};''')
                with self.assertRaisesRegex(quickjs.JSException, 'Unsupported JavaScript numeric key semantics'):
                    context.eval(daily._simulation_source())

    def test_fixture_results_are_completed_games_of_the_same_contract(self):
        slots = daily.planned_slots(DAY)[:2]
        with patch.object(daily, 'planned_slots', return_value=slots):
            fixture = daily._generate_fixture(DAY)
        self.assertEqual(len(fixture['rows']), len(slots))
        self.assertRegex(fixture['simulation_sha256'], r'^[a-f0-9]{64}$')
        for row, slot in zip(fixture['rows'], slots):
            salt = daily._number('choice', DAY, slot['tg_id'], 0) & 0xFFFFFFFF
            result = daily._play_one(daily._day_string(DAY), salt)
            self.assertEqual((row['score'], row['turn'], row['kills'], row['won']),
                             (result['score'], result['turn'], result['kills'], result['won']))
            self.assertEqual(row['class_id'], result['contract']['classId'])
            self.assertEqual(fixture['contract']['seed'], result['contract']['seed'])
            self.assertEqual(row.get('pending_rewards', []), result['rewards'])
            self.assertEqual(row['finished_at'], slot['finished_at'])
            self.assertEqual(row['display_name'], pilot_name(slot['tg_id']))

    def test_failed_simulation_is_retried_and_never_produces_a_partial_fixture(self):
        sample = daily._play_one('2026-12-06', 0)
        slots = daily.planned_slots(DAY)[:1]
        with patch.object(daily, 'planned_slots', return_value=slots), \
                patch.object(daily, '_play_one', side_effect=[RuntimeError('temporary'), sample]) as play:
            fixture = daily._generate_fixture(DAY)
            self.assertEqual(play.call_count, 2)
            self.assertNotEqual(play.call_args_list[0].args[1], play.call_args_list[1].args[1])
            self.assertEqual(fixture['rows'][0]['score'], sample['score'])
        with patch.object(daily, 'planned_slots', return_value=slots), \
                patch.object(daily, '_play_one', side_effect=RuntimeError('broken')) as play:
            with self.assertRaisesRegex(RuntimeError, 'Could not complete'):
                daily._generate_fixture(DAY)
            self.assertEqual(play.call_count, daily.MAX_SIMULATION_RETRIES)

    def test_unearned_rewards_and_invalid_game_results_are_rejected(self):
        result = {
            'contract': {'date': '2026-12-06', 'dayNum': 6, 'seed': 1, 'classId': 'mage', 'region': 'air',
                         'mode': 'sprint', 'difficulty': 1, 'targetTurn': 30, 'goldTurn': 50},
            'score': 3, 'turn': 29, 'kills': 4, 'won': False, 'xp': 4, 'gold': 4, 'upgrade': 4,
            'rewards': ['title_snow_catcher'],
        }
        with self.assertRaisesRegex(ValueError, 'not earned'):
            daily._check_simulation(result, '2026-12-06')
        result['turn'] = 30
        self.assertEqual(daily._check_simulation(result, '2026-12-06'), result)
        result['won'], result['score'] = True, 6
        with self.assertRaisesRegex(ValueError, 'victory'):
            daily._check_simulation(result, '2026-12-06')
        result.update(won=False, score=200_000)
        with self.assertRaisesRegex(ValueError, 'score differs'):
            daily._check_simulation(result, '2026-12-06')

    def test_game_and_packs_are_available_in_a_minimal_server_tree_without_node(self):
        root = Path(__file__).resolve().parent.parent
        ignore = (root / '.dockerignore').read_text(encoding='utf-8').splitlines()
        for required_rule in ('miniapp_preview/*', '!miniapp_preview/content/',
                              'miniapp_preview/content/*', '!miniapp_preview/content/advent/'):
            self.assertIn(required_rule, ignore)
        self.assertNotIn('lunapark-raid-magitech.html', ignore)
        self.assertIn('quickjs-ng==0.18.0.2', (root / 'requirements.txt').read_text(encoding='utf-8'))
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp)
            for name in ('raid_daily_rivals.py', 'raid_daily_rules.py', 'raid_leaderboard_rivals.py', 'lunapark-raid-magitech.html'):
                shutil.copy(root / name, target / name)
            (target / 'raid_data').mkdir()
            shutil.copy(root / 'raid_data' / 'daily_simulator_v1.js', target / 'raid_data')
            (target / 'miniapp_preview' / 'content').mkdir(parents=True)
            shutil.copytree(root / 'miniapp_preview' / 'content' / 'advent', target / 'miniapp_preview' / 'content' / 'advent')
            env = os.environ.copy()
            env['PATH'] = ''  # the production bot has no Node binary
            env['PYTHONPATH'] = str(target) + os.pathsep + env.get('PYTHONPATH', '')
            proc = subprocess.run([sys.executable, '-c',
                                   'import json,raid_daily_rivals as d; print(json.dumps(d._play_one("2027-01-24",123)))'],
                                  cwd=target, env=env, text=True, capture_output=True, check=True, timeout=45)
            result = json.loads(proc.stdout)
            self.assertEqual((result['score'], result['turn']), (124, 21))


class DailyScheduleTests(IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.db = make_fake_db()
        await add_daily_index(self.db)

    async def test_gradual_mixed_top_preserves_real_best_and_never_exposes_internal_fields(self):
        date = daily._day_string(DAY)
        user = {'tg_id': 55, 'display_name': 'Настоящий пилот', 'username': 'human'}
        profile = {'_id': 55, 'cosmetics': {'unlocked': ['badge_bell'], 'equipped': {'badge': 'badge_bell'}}}
        await self.db.raid_profiles.insert_one(deepcopy(profile))
        with patch.object(daily, '_generate_fixture', side_effect=example_fixture) as generate:
            await daily.ensure_daily_schedule(self.db, now_ms=START)
            run = {'daily_date': date, 'class_id': 'mage', 'score': 230, 'turn': 55,
                   'kills': 20, 'won': False, 'finished_at': START + 1}
            self.assertEqual(await raid_api.upsert_daily_run(self.db, user, run, now_ms=START + 1), (True, 230))
            self.assertEqual(await raid_api.upsert_daily_run(self.db, user, {**run, 'score': 50}, now_ms=START + 2), (False, 230))
            fixture = example_fixture(DAY)
            for now in (START, fixture['rows'][0]['finished_at'] - 1, fixture['rows'][0]['finished_at'],
                        START + DAY_MS // 2, START + DAY_MS - 1):
                expected = [row for row in fixture['rows'] if row['finished_at'] <= now]
                board = await raid_api.fetch_daily_leaderboard_data(self.db, date, tg_id=55, now_ms=now)
                self.assertEqual(board['total_players'], 1 + len(expected))
                expected_pairs = sorted([(55, 230, START + 1)]
                                        + [(r['tg_id'], r['score'], r['updated_at']) for r in expected],
                                        key=lambda row: (-row[1], row[2]))
                self.assertEqual([(r['tg_id'], r['score']) for r in board['entries']],
                                 [(uid, score) for uid, score, _ in expected_pairs])
                self.assertEqual(board['me']['badge'], 'badge_bell')
                self.assertTrue(all('synthetic' not in row and 'pending_rewards' not in row for row in board['entries']))
            self.assertGreater(board['me']['rank'], 1)
            self.assertLess(board['me']['rank'], board['total_players'])
            first = next(row for row in board['entries'] if row['tg_id'] == fixture['rows'][0]['tg_id'])
            self.assertEqual(first['title'], 'title_snow_catcher')
            self.assertEqual(first['display_name'], pilot_name(first['tg_id']))
            self.assertEqual(await self.db.raid_profiles.find_one({'_id': 55}), profile)
            self.assertEqual(generate.call_count, 1)  # reading never simulates gameplay
            self.assertEqual(await self.db.raid_daily_runs.count_documents({'daily_date': date, 'tg_id': 55}), 1)

    async def test_scheduler_recovers_yesterday_and_bounded_older_backlog(self):
        with patch.object(daily, '_generate_fixture', side_effect=example_fixture):
            await daily.ensure_daily_schedule(self.db, now_ms=START + DAY_MS // 2)
            now = START + 6 * DAY_MS + DAY_MS // 2
            await daily.ensure_daily_schedule(self.db, now_ms=now)
            schedule = self.db.db['raid_daily_schedule']
            self.assertIsNotNone(await schedule.find_one({'_id': f'v1:{daily._day_string(DAY + 6)}'}))
            self.assertIsNotNone(await schedule.find_one({'_id': f'v1:{daily._day_string(DAY + 5)}'}))
            self.assertIsNone(await schedule.find_one({'_id': f'v1:{daily._day_string(DAY - 1)}'}))
            previous = await raid_api.fetch_daily_leaderboard_data(self.db, daily._day_string(DAY + 5), now_ms=now)
            self.assertEqual(previous['total_players'], len(daily.planned_slots(DAY + 5)))
            for _ in range(7):
                await daily.ensure_daily_schedule(self.db, now_ms=now)
            state = await schedule.find_one({'_id': 'schedule:v1'})
            self.assertEqual(state['started_day'], DAY)
            self.assertEqual(state['completed_through'], DAY + 5)
            for day in range(DAY, DAY + 6):
                self.assertEqual(await self.db.raid_daily_runs.count_documents({'daily_date': daily._day_string(day)}),
                                 len(daily.planned_slots(day)))

    async def test_concurrent_workers_keep_first_stored_fixture_and_insert_once(self):
        barrier, lock = threading.Barrier(2), threading.Lock()
        calls = 0
        def generate(day):
            nonlocal calls
            with lock:
                calls += 1
                variant = calls
            barrier.wait(timeout=8)
            return example_fixture(day, score_offset=variant * 1000)
        with patch.object(daily, '_generate_fixture', side_effect=generate):
            await asyncio.gather(daily.ensure_daily_schedule(self.db, now_ms=START + DAY_MS - 1),
                                 daily.ensure_daily_schedule(self.db, now_ms=START + DAY_MS - 1))
        stored = await self.db.db['raid_daily_schedule'].find_one({'_id': f'v1:{daily._day_string(DAY)}'})
        actual = await self.db.raid_daily_runs.find({'daily_date': daily._day_string(DAY)}).to_list(length=50)
        self.assertEqual(calls, 2)
        self.assertEqual(len(actual), len(stored['rows']))
        self.assertEqual({r['_id']: r['score'] for r in actual}, {r['_id']: r['score'] for r in stored['rows']})
        self.assertEqual(len({r['tg_id'] for r in actual}), len(actual))
        self.assertEqual(await daily.ensure_daily_schedule(self.db, now_ms=START + DAY_MS - 1), 0)

    async def test_rewards_are_idempotent_and_older_backfill_cannot_overwrite_newer(self):
        uid = RIVAL_ID_BASE
        human = {'_id': 55, 'cosmetics': {'unlocked': ['badge_bell'], 'equipped': {'badge': 'badge_bell'}}}
        await self.db.raid_profiles.insert_one(deepcopy(human))
        async def insert(date, row_id, when, reward, tg_id=uid, synthetic=True):
            await self.db.raid_daily_runs.insert_one({
                '_id': row_id, 'daily_date': date, 'tg_id': tg_id, 'synthetic': synthetic,
                'finished_at': when, 'pending_rewards': [reward],
            })
        await insert('2026-12-06', 'old', START, 'title_frost_scout')
        await insert('2026-12-07', 'new', START + DAY_MS, 'title_snow_catcher')
        await insert('2026-12-07', 'human', START + DAY_MS, 'title_snap_lord', tg_id=55, synthetic=False)
        await asyncio.gather(*(daily._grant_due_rewards(self.db, '2026-12-07', START + 2 * DAY_MS) for _ in range(3)))
        await daily._grant_due_rewards(self.db, '2026-12-06', START + 2 * DAY_MS)
        await daily._grant_due_rewards(self.db, '2026-12-06', START + 2 * DAY_MS)
        profile = await self.db.raid_profiles.find_one({'_id': uid})
        self.assertEqual(set(profile['cosmetics']['unlocked']), {'title_frost_scout', 'title_snow_catcher'})
        self.assertEqual(profile['cosmetics']['equipped']['title'], 'title_snow_catcher')
        self.assertEqual(await self.db.raid_profiles.find_one({'_id': 55}), human)
        self.assertNotIn('pending_rewards', await self.db.raid_daily_runs.find_one({'_id': 'old'}))
        self.assertNotIn('pending_rewards', await self.db.raid_daily_runs.find_one({'_id': 'new'}))

    async def test_worn_rival_cosmetics_remain_visible_after_more_than_64_awards(self):
        uid = RIVAL_ID_BASE
        unlocked = [f'title_old_{n}' for n in range(70)] + ['badge_snowflake', 'title_snow_catcher']
        await self.db.raid_profiles.insert_one({'_id': uid, 'cosmetics': {
            'unlocked': unlocked, 'equipped': {'badge': 'badge_snowflake', 'title': 'title_snow_catcher'},
        }})
        cosmetics = await raid_api._load_profile_cosmetics_map(self.db, [uid])
        self.assertEqual(cosmetics[uid], {'badge': 'badge_snowflake', 'title': 'title_snow_catcher'})
        self.assertEqual((await self.db.raid_profiles.find_one({'_id': uid}))['cosmetics']['unlocked'], unlocked)

    async def test_existing_daily_fixture_is_not_rewritten_by_a_new_star_schedule(self):
        date = '2026-12-09'
        day = daily._parse_day(date)
        existing = example_fixture(day, legacy=True)
        existing['contract'] = {'date': date, 'classId': 'mage', 'star': False, 'targetTurn': 50}
        await self.db.db['raid_daily_schedule'].insert_one(deepcopy(existing))
        with patch.object(daily, '_generate_fixture', side_effect=example_fixture) as generate:
            await daily._ensure_day(self.db, day, day * DAY_MS + DAY_MS - 1)
            generate.assert_called_once_with(day)  # only the separate current fixture
        stored = await self.db.db['raid_daily_schedule'].find_one({'_id': f'v1:{date}'})
        current = await self.db.db['raid_daily_schedule'].find_one({'_id': f'v2:{date}'})
        self.assertEqual(stored, existing)
        self.assertIsNotNone(current)
        self.assertEqual(await self.db.raid_daily_runs.count_documents({'daily_date': date}), len(existing['rows']))
        self.assertEqual(await self.db.db['raid_daily_runs_v2'].count_documents({'daily_date': date}), len(current['rows']))
        self.assertFalse(stored['contract']['star'], 'already materialized rules stay historical')

    async def test_scheduler_generates_a_separate_board_for_a_partial_legacy_pack(self):
        date = '2027-01-13'
        day = daily._parse_day(date)
        self.assertEqual(daily.daily_rules(date).legacy.challenge, daily.daily_rules(date).current.challenge)
        with patch.object(daily, '_generate_fixture', side_effect=example_fixture) as generate:
            await daily._ensure_day(self.db, day, (day + 1) * DAY_MS - 1)
        self.assertEqual(generate.call_count, 2)
        self.assertEqual(generate.call_args_list[0].kwargs, {'legacy': True})
        schedule = self.db.db['raid_daily_schedule']
        old = await schedule.find_one({'_id': f'v1:{date}'})
        current = await schedule.find_one({'_id': f'v2:{date}'})
        self.assertIsNotNone(old)
        self.assertIsNotNone(current)
        self.assertEqual(await self.db.raid_daily_runs.count_documents({'daily_date': date}), len(old['rows']))
        self.assertEqual(await self.db.db['raid_daily_runs_v2'].count_documents({'daily_date': date}), len(current['rows']))

    async def test_failed_generation_retries_without_hiding_human_results(self):
        date = daily._day_string(DAY)
        await self.db.raid_daily_runs.insert_one({
            'daily_date': date, 'tg_id': 55, 'display_name': 'Человек', 'score': 321,
            'turn': 40, 'class_id': 'mage', 'updated_at': START, 'finished_at': START,
        })
        with patch.object(daily, '_generate_fixture', side_effect=OSError('engine unavailable')):
            with self.assertRaises(OSError):
                await daily.ensure_daily_schedule(self.db, now_ms=START + DAY_MS // 2)
        self.assertIsNone(await self.db.db['raid_daily_schedule'].find_one({'_id': f'v1:{date}'}))
        board = await raid_api.fetch_daily_leaderboard_data(self.db, date, now_ms=START + DAY_MS // 2)
        self.assertEqual([(r['tg_id'], r['score']) for r in board['entries']], [(55, 321)])
        with patch.object(daily, 'materialize_day', side_effect=OSError('temporary write failure')):
            with self.assertLogs('raid_api', level='ERROR'):
                board = await raid_api.fetch_daily_leaderboard_data(self.db, date, now_ms=START + DAY_MS // 2)
        self.assertEqual([(r['tg_id'], r['score']) for r in board['entries']], [(55, 321)])
        with patch.object(daily, '_generate_fixture', side_effect=example_fixture):
            await daily.ensure_daily_schedule(self.db, now_ms=START + DAY_MS // 2)
        board = await raid_api.fetch_daily_leaderboard_data(self.db, date, now_ms=START + DAY_MS // 2)
        self.assertGreater(board['total_players'], 1)

    async def test_scheduler_registration_and_job_work_without_a_viewer(self):
        import app_setup
        import database
        job = next(job for job in app_setup.create_scheduler().get_jobs()
                   if job.func.__name__ == 'update_raid_daily_leaderboard')
        self.assertEqual(job.trigger.interval, timedelta(minutes=15))
        self.assertEqual(job.max_instances, 1)
        self.assertTrue(job.coalesce)
        self.assertIsNotNone(job.next_run_time)
        with patch.object(database, 'db', self.db), patch.object(daily, '_generate_fixture', side_effect=example_fixture), \
                patch('raid_daily_rivals.time.time', return_value=(START + DAY_MS // 2) / 1000):
            await app_setup.update_raid_daily_leaderboard()
        self.assertGreater(await self.db.raid_daily_runs.count_documents({}), 0)


class DailyBestConcurrencyTests(IsolatedAsyncioTestCase):
    async def test_equal_score_preserves_existing_turn_and_victory_tie_rules(self):
        db = make_fake_db()
        await add_daily_index(db)
        user = {'tg_id': 55, 'display_name': 'Пилот', 'username': ''}
        run = {'daily_date': daily._day_string(DAY), 'class_id': 'mage', 'score': 500,
               'turn': 50, 'kills': 10, 'won': False, 'finished_at': START}
        self.assertEqual(await raid_api.upsert_daily_run(db, user, run, now_ms=START), (True, 500))
        self.assertEqual(await raid_api.upsert_daily_run(db, user, {**run, 'turn': 60}, now_ms=START + 1), (True, 500))
        self.assertEqual(await raid_api.upsert_daily_run(db, user, {**run, 'turn': 55}, now_ms=START + 2), (False, 500))
        self.assertEqual(await raid_api.upsert_daily_run(db, user, {**run, 'turn': 100, 'won': True}, now_ms=START + 3), (True, 500))
        self.assertEqual(await raid_api.upsert_daily_run(db, user, {**run, 'score': 499, 'turn': 100, 'won': True},
                                                         now_ms=START + 4), (False, 500))
        stored = await db.raid_daily_runs.find_one({'daily_date': run['daily_date'], 'tg_id': user['tg_id']})
        self.assertTrue(stored['won'])
        self.assertEqual((stored['score'], stored['turn'], stored['updated_at']), (500, 100, START + 3))

    async def test_simultaneous_first_submissions_never_lose_the_higher_score(self):
        db = make_fake_db()
        await add_daily_index(db)
        real = db.raid_daily_runs
        both_read, high_inserted = asyncio.Event(), asyncio.Event()
        reads = 0
        class StagedCollection:
            async def update_one(self, *args, **kwargs):
                return await real.update_one(*args, **kwargs)
            async def find_one(self, *args, **kwargs):
                nonlocal reads
                result = await real.find_one(*args, **kwargs)
                if result is None and reads < 2:
                    reads += 1
                    if reads == 2:
                        both_read.set()
                    await asyncio.wait_for(both_read.wait(), 5)
                return result
            async def insert_one(self, doc):
                if doc['score'] == 200:
                    await asyncio.wait_for(high_inserted.wait(), 5)
                result = await real.insert_one(doc)
                if doc['score'] == 1000:
                    high_inserted.set()
                return result
        db.raid_daily_runs = StagedCollection()
        user = {'tg_id': 55, 'display_name': 'Пилот', 'username': ''}
        run = {'daily_date': daily._day_string(DAY), 'class_id': 'mage', 'score': 1000,
               'turn': 60, 'kills': 10, 'won': False, 'finished_at': START}
        high, low = await asyncio.gather(raid_api.upsert_daily_run(db, user, run, now_ms=START),
                                         raid_api.upsert_daily_run(db, user, {**run, 'score': 200}, now_ms=START + 1))
        self.assertEqual(high, (True, 1000))
        self.assertEqual(low, (False, 1000))
        self.assertEqual(await real.count_documents({'tg_id': 55}), 1)
        self.assertEqual((await real.find_one({'tg_id': 55}))['score'], 1000)


class DailyHttpTests(AioHTTPTestCase):
    async def get_application(self):
        self.db = make_fake_db()
        await add_daily_index(self.db)
        app = web.Application()
        raid_api.register_raid_routes(app, db_inst=self.db, bot_token=TEST_BOT_TOKEN)
        return app

    async def test_rollout_separates_rules_but_keeps_legacy_and_current_player_data(self):
        class FrozenDatetime(datetime):
            @classmethod
            def now(cls, tz=None):
                return cls(2026, 12, 9, 12, tzinfo=tz)

        with patch.object(raid_api, 'datetime', FrozenDatetime):
            a = await (await self.client.post('/api/raid/guest/register', json={'device_label': 'Old'})).json()
            b = await (await self.client.post('/api/raid/guest/register', json={'device_label': 'New'})).json()
            ha = {'Authorization': f"Bearer {a['token']}"}
            hb = {'Authorization': f"Bearer {b['token']}"}
            uid_a, uid_b = a['user']['tg_id'], b['user']['tg_id']
            payload = {'daily_date': '2026-12-09', 'class_id': 'mage', 'score': 1000,
                       'turn': 55, 'kills': 20, 'won': False}

            old = await self.client.post('/api/raid/daily/submit', headers=ha, json=payload)
            self.assertEqual(old.status, 200)
            new_b = await self.client.post('/api/raid/daily/v2/submit', headers=hb,
                                           json={**payload, 'score': 500, 'daily_challenge': 'double_boss'})
            self.assertEqual(new_b.status, 200)
            self.assertEqual((await new_b.json())['ruleset'], 'current')
            new_a = await self.client.post('/api/raid/daily/v2/submit', headers=ha,
                                           json={**payload, 'score': 700, 'daily_challenge': 'double_boss'})
            self.assertEqual(new_a.status, 200)

            # A run started before upgrading keeps its actual normal rules and
            # improves the old board without replacing the new best.
            saved = await self.client.post('/api/raid/daily/v2/submit', headers=ha,
                                           json={**payload, 'score': 1200, 'daily_challenge': ''})
            self.assertEqual(saved.status, 200)
            self.assertEqual((await saved.json())['ruleset'], 'legacy')
            for challenge in ('fast_boss', 'invented', None):
                bad = await self.client.post('/api/raid/daily/v2/submit', headers=ha,
                                             json={**payload, 'score': 3000, 'daily_challenge': challenge})
                self.assertEqual(bad.status, 409)
                self.assertEqual((await bad.json())['error'], 'daily_rules_mismatch')
            old_board = await (await self.client.get('/api/raid/daily/leaderboard?date=2026-12-09', headers=ha)).json()
            new_board = await (await self.client.get('/api/raid/daily/v2/leaderboard?date=2026-12-09', headers=ha)).json()
            self.assertEqual([(x['tg_id'], x['score']) for x in old_board['entries']], [(uid_a, 1200)])
            self.assertEqual([(x['tg_id'], x['score']) for x in new_board['entries']], [(uid_a, 700), (uid_b, 500)])
            self.assertEqual(new_board['ruleset'], 'current')
            with patch.object(raid_api.raid_daily_rules, 'daily_rules', side_effect=OSError('missing pack')):
                unavailable = await self.client.post('/api/raid/daily/v2/submit', headers=ha,
                                                     json={**payload, 'daily_challenge': 'double_boss'})
                self.assertEqual(unavailable.status, 503)
                self.assertEqual((await unavailable.json())['error'], 'daily_rules_unavailable')
                unavailable = await self.client.get('/api/raid/daily/v2/leaderboard?date=2026-12-09')
                self.assertEqual(unavailable.status, 503)
            self.assertEqual((await self.db.db['raid_daily_runs_v2'].find_one({'tg_id': uid_a}))['score'], 700)

            # On a normal day both versions still share one board.
            shared = {**payload, 'daily_date': '2026-12-10', 'score': 300}
            self.assertEqual((await self.client.post('/api/raid/daily/submit', headers=hb, json=shared)).status, 200)
            new_shared = await self.client.post('/api/raid/daily/v2/submit', headers=ha,
                                                json={**shared, 'daily_challenge': ''})
            self.assertEqual((await new_shared.json())['ruleset'], 'shared')
            left = await (await self.client.get('/api/raid/daily/leaderboard?date=2026-12-10')).json()
            right = await (await self.client.get('/api/raid/daily/v2/leaderboard?date=2026-12-10')).json()
            self.assertEqual([(x['tg_id'], x['score']) for x in left['entries']],
                             [(x['tg_id'], x['score']) for x in right['entries']])
            self.assertEqual(right['total_players'], 2)

            # Rename, guest linking and profile reset cover both collections.
            rename = await self.client.post('/api/raid/profile/name', headers=ha, json={'display_name': 'Iron Pilot'})
            self.assertEqual(rename.status, 200)
            for collection in (self.db.raid_daily_runs, self.db.db['raid_daily_runs_v2']):
                self.assertTrue(all(row['display_name'] == 'Iron Pilot'
                                    for row in await collection.find({'tg_id': uid_a}).to_list(length=10)))
            target = {'tg_id': 55501, 'display_name': 'Pilot', 'username': ''}
            merged = await raid_api.merge_guest_into_user(self.db, target, a['token'])
            self.assertTrue(merged['ok'])
            self.assertEqual(merged['merged_daily'], 3)
            self.assertEqual((await self.db.raid_daily_runs.find_one({'tg_id': 55501, 'daily_date': '2026-12-09'}))['score'], 1200)
            self.assertEqual((await self.db.db['raid_daily_runs_v2'].find_one({'tg_id': 55501, 'daily_date': '2026-12-09'}))['score'], 700)
            self.assertEqual(await self.db.raid_daily_runs.count_documents({'tg_id': uid_a}), 0)
            self.assertEqual(await self.db.db['raid_daily_runs_v2'].count_documents({'tg_id': uid_a}), 0)
            await raid_api.reset_user_profile(self.db, target)
            self.assertEqual(await self.db.raid_daily_runs.count_documents({'tg_id': 55501}), 0)
            self.assertEqual(await self.db.db['raid_daily_runs_v2'].count_documents({'tg_id': 55501}), 0)

    async def test_partial_old_pack_and_resumed_battle_never_enter_the_new_normal_board(self):
        class FrozenDatetime(datetime):
            @classmethod
            def now(cls, tz=None):
                return cls(2027, 1, 13, 12, tzinfo=tz)

        with patch.object(raid_api, 'datetime', FrozenDatetime):
            old_user = await (await self.client.post('/api/raid/guest/register', json={'device_label': 'Old'})).json()
            new_user = await (await self.client.post('/api/raid/guest/register', json={'device_label': 'New'})).json()
            old_headers = {'Authorization': f"Bearer {old_user['token']}"}
            new_headers = {'Authorization': f"Bearer {new_user['token']}"}
            old_id, new_id = old_user['user']['tg_id'], new_user['user']['tg_id']
            payload = {'daily_date': '2027-01-13', 'class_id': 'mage', 'score': 1000,
                       'turn': 30, 'kills': 20, 'won': False}

            # An old client with only the manifest runs fast_boss but cannot
            # declare it. Its untagged result stays on the legacy endpoint.
            old = await self.client.post('/api/raid/daily/submit', headers=old_headers, json=payload)
            self.assertEqual(old.status, 200)
            current = await self.client.post('/api/raid/daily/v2/submit', headers=new_headers,
                                             json={**payload, 'score': 500, 'daily_challenge': ''})
            self.assertEqual(current.status, 200)
            self.assertEqual((await current.json())['ruleset'], 'current')
            # The same legacy fight resumed after upgrading reports its frozen
            # fast-boss rule and is routed back to the legacy board.
            resumed = await self.client.post('/api/raid/daily/v2/submit', headers=new_headers,
                                             json={**payload, 'score': 800, 'daily_challenge': 'fast_boss'})
            self.assertEqual(resumed.status, 200)
            self.assertEqual((await resumed.json())['ruleset'], 'legacy')
            bad = await self.client.post('/api/raid/daily/v2/submit', headers=new_headers,
                                         json={**payload, 'daily_challenge': 'double_boss'})
            self.assertEqual(bad.status, 409)
            old_board = await (await self.client.get('/api/raid/daily/leaderboard?date=2027-01-13')).json()
            new_board = await (await self.client.get('/api/raid/daily/v2/leaderboard?date=2027-01-13')).json()
            self.assertEqual([(row['tg_id'], row['score']) for row in old_board['entries']],
                             [(old_id, 1000), (new_id, 800)])
            self.assertEqual([(row['tg_id'], row['score']) for row in new_board['entries']], [(new_id, 500)])
            self.assertEqual(new_board['ruleset'], 'current')

    async def test_guest_submits_best_and_sees_mixed_daily_results_over_http(self):
        date = datetime.now(timezone.utc).strftime('%Y-%m-%d')
        day = daily._parse_day(date)
        now_ms = (day + 1) * DAY_MS - 1
        with patch.object(daily, '_generate_fixture', side_effect=example_fixture), \
                patch('raid_api.time.time', return_value=now_ms / 1000):
            await daily.ensure_daily_schedule(self.db, now_ms=now_ms)
            register = await self.client.post('/api/raid/guest/register', json={'device_label': 'Web'})
            guest = await register.json()
            self.assertEqual(register.status, 200)
            uid = guest['user']['tg_id']
            headers = {'Authorization': f"Bearer {guest['token']}"}
            payload = {'daily_date': date, 'class_id': 'mage', 'score': 230, 'turn': 55, 'kills': 20, 'won': False}
            first = await self.client.post('/api/raid/daily/submit', headers=headers, json=payload)
            self.assertEqual(first.status, 200)
            self.assertTrue((await first.json())['is_new_best'])
            second = await self.client.post('/api/raid/daily/submit', headers=headers, json={**payload, 'score': 50})
            self.assertEqual(second.status, 200)
            self.assertEqual((await second.json())['best_score'], 230)
            response = await self.client.get(f'/api/raid/daily/leaderboard?date={date}', headers=headers)
            board = await response.json()
            self.assertEqual(response.status, 200)
            self.assertEqual(board['total_players'], len(daily.planned_slots(day)) + 1)
            self.assertEqual(board['me']['tg_id'], uid)
            self.assertEqual(board['me']['score'], 230)
            self.assertTrue(any(row['title'] == 'title_snow_catcher' for row in board['entries']))
            self.assertTrue(all('synthetic' not in row and 'pending_rewards' not in row for row in board['entries']))
