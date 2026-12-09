"""Tests for RAID: Магия стали cloud API (raid_api.py) and public bot handlers (handlers/raid_public.py)."""
from datetime import datetime, timezone
import asyncio
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import time
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, patch
from urllib.parse import urlencode

os.environ.setdefault('MONGO_URI', 'mongodb://localhost:27017')
os.environ.setdefault('TELEGRAM_TOKEN', '123456:TESTTOKEN_RAID')

from aiohttp import web
from aiohttp.test_utils import AioHTTPTestCase
from mongomock_motor import AsyncMongoMockClient

import raid_api
from handlers import raid_public

TEST_BOT_TOKEN = '123456:TESTTOKEN_RAID'


def build_init_data(
    user_id: int,
    *,
    first_name: str = 'Тест',
    last_name: str = 'Пилот',
    username: str = 'pilot',
    auth_date: int | None = None,
    bot_token: str = TEST_BOT_TOKEN,
    tamper_hash: bool = False,
) -> str:
    user_json = json.dumps(
        {
            'id': user_id,
            'first_name': first_name,
            'last_name': last_name,
            'username': username,
        },
        separators=(',', ':'),
        ensure_ascii=False,
    )
    fields = {
        'auth_date': str(int(time.time()) if auth_date is None else auth_date),
        'query_id': 'AAHdF6IQAAAAAN0XohDhrOrc',
        'user': user_json,
    }
    check_string = '\n'.join(f'{k}={fields[k]}' for k in sorted(fields))
    secret = hmac.new(b'WebAppData', bot_token.encode('utf-8'), hashlib.sha256).digest()
    digest = hmac.new(secret, check_string.encode('utf-8'), hashlib.sha256).hexdigest()
    if tamper_hash:
        digest = ('0' if digest[0] != '0' else '1') + digest[1:]
    fields['hash'] = digest
    return urlencode(fields)


def make_fake_db():
    client = AsyncMongoMockClient()
    base = client['raid_test_db']
    return SimpleNamespace(
        db=base,
        raid_profiles=base['raid_profiles'],
        raid_runs=base['raid_runs'],
        raid_daily_runs=base['raid_daily_runs'],
        raid_challenges=base['raid_challenges'],
        raid_auth_nonces=base['raid_auth_nonces'],
        raid_app_sessions=base['raid_app_sessions'],
        settings=base['settings'],
    )


class RaidUnitTests(unittest.TestCase):
    def test_telegram_mech_labels_match_both_game_catalogs(self):
        # These catalogs live in JS, while the bot runs without the Mini App
        # sources in its container. Check both copies whenever Python changes.
        root = Path(__file__).resolve().parents[1]
        ru_src = (root / 'miniapp_preview/src/config_data.js').read_text(encoding='utf-8')
        ru_block = ru_src.split('export const CLASSES = [', 1)[1].split('\n];', 1)[0]
        ru_names = dict(re.findall(
            r"\{\s*id:\s*'([a-z_]+)'\s*,\s*native:\s*\d+\s*,\s*name:\s*'([^']+)'",
            ru_block,
        ))
        en_src = (root / 'miniapp_preview/src/locale_en.js').read_text(encoding='utf-8')
        en_block = en_src.split('  CLASSES: {', 1)[1].split('\n  RACE_INFO: {', 1)[0]
        en_names = dict(re.findall(r"(?m)^    ([a-z_]+):\s*\{\s*name:\s*'([^']+)'", en_block))
        self.assertEqual(set(ru_names), set(raid_api.VALID_CLASS_IDS))
        self.assertEqual(raid_api.CLASS_LABELS, ru_names)
        self.assertEqual(raid_public.CLASS_LABELS_EN, en_names)

    def test_telegram_leaderboard_labels_all_mechs_and_not_pilots(self):
        expected = {
            'adventurer': ('Авантюрист', 'Adventurer'),
            'barbarian': ('Варвар', 'Barbarian'),
            'mage': ('Маг', 'Mage'),
            'ranger': ('Разведчик', 'Ranger'),
            'rogue': ('Вор', 'Rogue'),
            'paladin': ('Паладин', 'Paladin'),
            'priest': ('Жрец', 'Priest'),
            'raider': ('Разбойник', 'Raider'),
            'warrior': ('Воин', 'Warrior'),
            'assassin': ('Ассасин', 'Assassin'),
        }
        self.assertEqual(set(expected), set(raid_api.VALID_CLASS_IDS))
        for class_id, (ru_name, en_name) in expected.items():
            with self.subTest(class_id=class_id):
                board = {
                    'category': 1, 'total_players': 11,
                    'entries': [{
                        'rank': 1, 'tg_id': 1, 'display_name': '<Pilot & Co>',
                        'class_id': class_id, 'class_config': {'race': 'Elf'},
                        'score': 1234, 'turn': 40, 'won': True,
                    }],
                    # The same mech may have a different independently chosen pilot.
                    'me': {
                        'rank': 11, 'tg_id': 2, 'class_id': class_id,
                        'class_config': {'race': 'Changeling'}, 'score': 500,
                    },
                }
                ru = raid_public.format_leaderboard_html(board, lang='ru')
                en = raid_public.format_leaderboard_html(board, lang='en')
                self.assertIn('<b>&lt;Pilot &amp; Co&gt;</b>', ru)
                self.assertIn(f'<b>1 234</b> очк. · мех «{ru_name}», ход 40 👑', ru)
                self.assertIn(f'<b>500</b> очк. (мех «{ru_name}»)', ru)
                self.assertIn(f'<b>1,234</b> pts · mech {en_name}, turn 40 👑', en)
                self.assertIn(f'<b>500</b> pts (mech {en_name})', en)
                self.assertNotIn('Биохимик', ru)
                self.assertNotIn('Тактик', ru)
                self.assertNotIn('Biochemist', en)
                self.assertNotIn('Tactician', en)

    def test_telegram_leaderboard_does_not_guess_unknown_or_missing_mech(self):
        invalid_ids = ({}, {'class_id': None}, {'class_id': ''},
                       {'class_id': '<b>unknown</b>'}, {'class_id': []}, {'class_id': {}})
        for class_fields in invalid_ids:
            with self.subTest(class_fields=class_fields):
                board = {
                    'category': 1, 'total_players': 2,
                    'entries': [{'rank': 1, 'tg_id': 1, 'score': 100, **class_fields}],
                    'me': {'rank': 2, 'tg_id': 2, 'score': 50, **class_fields},
                }
                ru = raid_public.format_leaderboard_html(board, lang='ru')
                en = raid_public.format_leaderboard_html(board, lang='en')
                self.assertEqual(ru.count('мех неизвестен'), 2)
                self.assertEqual(en.count('unknown mech'), 2)
                self.assertNotIn('Авантюрист', ru)
                self.assertNotIn('Adventurer', en)
                self.assertNotIn('<b>unknown</b>', ru + en)

    def test_verify_init_data_valid_and_rejections(self):
        good = build_init_data(42, first_name='Алекс', last_name='Шторм', username='astorm')
        parsed = raid_api.verify_telegram_init_data(good, bot_token=TEST_BOT_TOKEN)
        self.assertIsNotNone(parsed)
        self.assertEqual(parsed['tg_id'], 42)
        self.assertEqual(parsed['display_name'], 'Алекс Шторм')
        self.assertEqual(parsed['username'], 'astorm')

        tampered = build_init_data(42, tamper_hash=True)
        self.assertIsNone(raid_api.verify_telegram_init_data(tampered, bot_token=TEST_BOT_TOKEN))

        wrong_token = build_init_data(42, bot_token='999999:OTHER')
        self.assertIsNone(raid_api.verify_telegram_init_data(wrong_token, bot_token=TEST_BOT_TOKEN))

        expired = build_init_data(42, auth_date=int(time.time()) - 20 * 24 * 3600)
        self.assertIsNone(raid_api.verify_telegram_init_data(expired, bot_token=TEST_BOT_TOKEN))

    def test_validate_run_payload_and_anticheat(self):
        good, err = raid_api.validate_run_payload({
            'id': 'run-1234',
            'type': 1,
            'classId': 'mage',
            'difficulty': 1,
            'score': 4200,
            'turn': 210,
            'kills': 88,
            'xp': 700,
            'gold': 900,
            'upgrade': 600,
            'won': False,
            'skills': [{'id': 'heal', 'level': 3}],
        })
        self.assertIsNone(err)
        self.assertEqual(good['category'], 1)
        self.assertEqual(good['class_id'], 'mage')

        # Category/difficulty mismatch rejected
        _, err = raid_api.validate_run_payload({
            'id': 'run-bad-diff', 'type': 2, 'classId': 'mage', 'difficulty': 1, 'score': 1000, 'turn': 50,
        })
        self.assertEqual(err, 'difficulty_category_mismatch')

        # Absurd forged score rejected
        _, err = raid_api.validate_run_payload({
            'id': 'run-cheat', 'type': 1, 'classId': 'mage', 'difficulty': 1,
            'score': 200_000, 'turn': 2, 'xp': 0, 'gold': 0, 'upgrade': 0,
        })
        self.assertEqual(err, 'score_out_of_bounds')

        # Unknown class rejected
        _, err = raid_api.validate_run_payload({
            'id': 'run-cls', 'type': 1, 'classId': 'godmode', 'difficulty': 1, 'score': 100, 'turn': 5,
        })
        self.assertEqual(err, 'invalid_class_id')

    def test_advent_season_boundaries_souvenir_validation_and_full_archive(self):
        date = lambda iso: datetime.fromisoformat(iso).replace(tzinfo=timezone.utc)
        for before, first, last, after, cycle in [
            ('2027-02-25', '2027-02-26', '2027-03-04', '2027-03-05', '2027-winter'),
            ('2028-02-26', '2028-02-27', '2028-03-04', '2028-03-05', '2028-winter'),
            ('2027-05-28', '2027-05-29', '2027-06-04', '2027-06-05', '2027-spring'),
            ('2027-08-28', '2027-08-29', '2027-09-04', '2027-09-05', '2027-summer'),
            ('2027-11-27', '2027-11-28', '2027-12-04', '2027-12-05', '2027-autumn'),
        ]:
            with self.subTest(cycle=cycle):
                self.assertIsNone(raid_api._advent_transition(date(before)))
                self.assertEqual(raid_api._advent_transition(date(first))[0], cycle)
                self.assertEqual(raid_api._advent_transition(date(last))[0], cycle)
                self.assertIsNone(raid_api._advent_transition(date(after)))
        available = raid_api.advent_cosmetic_available
        self.assertFalse(available('title_ice_navigator', {}, date('2026-12-31')))
        self.assertTrue(available('title_ice_navigator', {}, date('2027-01-01')))
        self.assertTrue(available('title_ice_navigator', {}, date('2027-03-04')))
        self.assertFalse(available('title_ice_navigator', {}, date('2027-03-05')))
        self.assertFalse(available('title_ice_navigator', {}, date('2027-12-01')))
        self.assertTrue(available('title_ice_navigator', {}, date('2028-01-01')))
        self.assertTrue(available('trail_sparkler', {}, date('2027-06-01')))
        ts = lambda iso: int(date(iso).timestamp() * 1000)
        raw = {
            'unlocked': ['badge_snowflake', 'title_ice_navigator', 'trail_sparkler'] + [f'badge_extra_{i}' for i in range(120)],
            'souvenirs': {
                '2027-winter': {'id': 'badge_snowflake', 'chosenAt': ts('2027-02-26')},
                '2028-winter': {'id': 'trail_sparkler', 'chosenAt': ts('2028-02-27')},
                '2029-winter': {'id': 'title_ice_navigator', 'chosenAt': ts('2029-02-20')},
                '2030-winter': {'id': 'frame_polaris', 'chosenAt': ts('2030-02-27')},
            },
        }
        clean = raid_api.sanitize_cosmetics(raw)
        self.assertEqual(len(clean['unlocked']), 123, 'more than 64 earned items survive')
        self.assertEqual(list(clean['souvenirs']), ['2027-winter'])
        self.assertTrue(available('badge_snowflake', clean['souvenirs'], date('2027-06-01')))
        self.assertFalse(available('title_ice_navigator', clean['souvenirs'], date('2027-06-01')))
        months = {f'{2020 + i // 12:04d}-{i % 12 + 1:02d}': {'days': {'1': {'completed': True, 'claimed': True}}}
                  for i in range(60)}
        self.assertEqual(len(raid_api.sanitize_advent({'events': months})['events']), 60)

    def test_spring_advent_cosmetics_and_keepsakes_follow_the_shared_release_index(self):
        date = lambda iso: datetime.fromisoformat(iso).replace(tzinfo=timezone.utc)
        available = raid_api.advent_cosmetic_available
        for cid, first in [('ribbon_first_stream', '2027-03'),
                           ('badge_sprout_signal', '2027-04'),
                           ('title_first_bloom', '2027-05'),
                           ('frame_may_bloom', '2027-05')]:
            self.assertEqual(raid_api.ADVENT_COSMETIC_MONTHS[cid], first)
        self.assertFalse(available('ribbon_first_stream', {}, date('2027-02-28')))
        self.assertTrue(available('ribbon_first_stream', {}, date('2027-03-01')))
        self.assertFalse(available('badge_sprout_signal', {}, date('2027-03-31')))
        self.assertTrue(available('badge_sprout_signal', {}, date('2027-04-01')))
        self.assertFalse(available('title_first_bloom', {}, date('2027-04-30')))
        self.assertTrue(available('title_first_bloom', {}, date('2027-05-01')))
        self.assertTrue(available('title_first_bloom', {}, date('2027-06-04')))
        self.assertFalse(available('title_first_bloom', {}, date('2027-06-05')))
        self.assertFalse(available('title_first_bloom', {}, date('2028-04-30')))
        self.assertTrue(available('title_first_bloom', {}, date('2028-05-01')))
        ts = lambda iso: int(date(iso).timestamp() * 1000)
        clean = raid_api.sanitize_cosmetics({
            'unlocked': ['frame_polaris', 'ribbon_first_stream', 'title_first_bloom'],
            'souvenirs': {
                '2027-winter': {'id': 'frame_polaris', 'chosenAt': ts('2027-03-04')},
                '2027-spring': {'id': 'ribbon_first_stream', 'chosenAt': ts('2027-06-04')},
                '2028-spring': {'id': 'frame_polaris', 'chosenAt': ts('2028-06-04')},
            },
        })
        self.assertEqual(set(clean['souvenirs']), {'2027-winter', '2027-spring'})
        self.assertTrue(available('frame_polaris', clean['souvenirs'], date('2027-06-05')))
        self.assertTrue(available('ribbon_first_stream', clean['souvenirs'], date('2027-06-05')))
        self.assertFalse(available('title_first_bloom', clean['souvenirs'], date('2027-06-05')))
        self.assertIn('title_first_bloom', clean['unlocked'], 'archiving never deletes a reward')

    def test_summer_autumn_keepsakes_respect_utc_release_archive_and_ownership(self):
        date = lambda iso: datetime.fromisoformat(iso).replace(tzinfo=timezone.utc)
        ts = lambda iso: int(date(iso).timestamp() * 1000)
        available = raid_api.advent_cosmetic_available
        for cid, first in [('title_sunrise_runner', '2027-06'), ('frame_sunwheel', '2027-07'),
                           ('title_horizon_watcher', '2027-08'), ('frame_amber_leaves', '2027-09'),
                           ('frame_lantern_mist', '2027-10'), ('title_frost_runner', '2027-11')]:
            self.assertEqual(raid_api.ADVENT_COSMETIC_MONTHS[cid], first)
        self.assertFalse(available('title_horizon_watcher', {}, date('2027-07-31T23:59:59')))
        self.assertTrue(available('title_horizon_watcher', {}, date('2027-08-01T00:00:00')))
        self.assertTrue(available('frame_thunder_horizon', {}, date('2027-09-04T23:59:59')))
        self.assertFalse(available('frame_thunder_horizon', {}, date('2027-09-05T00:00:00')))
        self.assertFalse(available('frame_thunder_horizon', {}, date('2028-07-31T23:59:59')))
        self.assertTrue(available('frame_thunder_horizon', {}, date('2028-08-01T00:00:00')))
        self.assertTrue(available('frame_first_frost', {}, date('2027-12-04T23:59:59')))
        self.assertFalse(available('frame_first_frost', {}, date('2027-12-05T00:00:00')))
        clean = raid_api.sanitize_cosmetics({
            'unlocked': ['title_horizon_watcher', 'frame_thunder_horizon', 'title_frost_runner', 'frame_first_frost', 'trail_sparkler'],
            'souvenirs': {
                '2027-summer': {'id': 'title_horizon_watcher', 'chosenAt': ts('2027-08-29T00:00:00')},
                '2027-autumn': {'id': 'title_frost_runner', 'chosenAt': ts('2027-12-04T23:59:59')},
                '2028-summer': {'id': 'frame_sunwheel', 'chosenAt': ts('2028-08-29T00:00:00')},  # not owned
                '2028-autumn': {'id': 'trail_sparkler', 'chosenAt': ts('2028-11-28T00:00:00')},  # separate event
                '2029-summer': {'id': 'title_horizon_watcher', 'chosenAt': ts('2029-08-28T23:59:59')},  # too early
            },
        })
        self.assertEqual(set(clean['souvenirs']), {'2027-summer', '2027-autumn'})
        for cid in ('title_horizon_watcher', 'title_frost_runner', 'trail_sparkler'):
            self.assertTrue(available(cid, clean['souvenirs'], date('2027-12-05T00:00:00')))
        for cid in ('frame_thunder_horizon', 'frame_first_frost'):
            self.assertFalse(available(cid, clean['souvenirs'], date('2027-12-05T00:00:00')))
            self.assertIn(cid, clean['unlocked'])

    def test_annual_advent_stamps_and_receipts_merge_without_old_client_loss(self):
        owned = ['frame_first_thaw', 'badge_advent_2027', 'badge_first_drop', 'trail_sparkler']
        clean = raid_api.sanitize_cosmetics({
            'unlocked': owned,
            'stamps': {'frame_first_thaw': 2028, 'badge_advent_2027': 2027,
                       'badge_first_drop': True, 'trail_sparkler': 2026,
                       'badge_unowned': 2027},
        })
        self.assertEqual(clean['stamps'], {'frame_first_thaw': 2028, 'badge_advent_2027': 2027})
        self.assertEqual(raid_api._sanitize_advent_stamps({'badge_advent_2027': 2028}, owned),
                         {'badge_advent_2027': 2028}, 'the exclusive year is not necessarily the acquisition year')
        self.assertEqual(raid_api._sanitize_advent_stamps({'badge_advent_2027': 2026}, owned), {})
        user = {'tg_id': 77, 'display_name': 'Игрок', 'username': 'player'}
        existing = {'cosmetics': clean, 'advent': {'events': {'2028-03': {'days': {
            '2': {'claimed': True, 'completed': True, 'rewardIds': ['frame_first_thaw', 'trail_sparkler', 'frame_first_thaw']},
        }}}}, 'client_updated_at': 2000}
        incoming = {
            # A partial save can date an item already in the cloud inventory.
            'cosmetics': {'unlocked': [], 'stamps': {'frame_first_thaw': 2027, 'badge_first_drop': 2026}},
            'advent': {'events': {'2028-03': {'days': {'2': {'claimed': True, 'rewardIds': ['badge_first_drop']}}}}},
            'client_updated_at': 1000,
        }
        merged = raid_api.merge_raid_profile(existing, incoming, user, now_ms=4000)
        self.assertEqual(merged['cosmetics']['stamps']['frame_first_thaw'], 2027)
        self.assertNotIn('badge_first_drop', merged['cosmetics']['stamps'])  # before its release
        self.assertEqual(merged['cosmetics']['stamps']['badge_advent_2027'], 2027)
        self.assertEqual(merged['advent']['events']['2028-03']['days']['2']['rewardIds'],
                         ['frame_first_thaw', 'badge_first_drop'])
        stale = raid_api.merge_raid_profile(merged, {'cosmetics': {'unlocked': ['trail_sparkler']},
            'advent': {'events': {'2028-03': {'days': {'2': {'claimed': True}}}}}}, user, now_ms=5000)
        self.assertEqual(stale['cosmetics']['stamps'], merged['cosmetics']['stamps'])
        self.assertIn('badge_advent_2027', stale['cosmetics']['unlocked'])
        self.assertEqual(stale['advent']['events']['2028-03']['days']['2']['rewardIds'],
                         ['frame_first_thaw', 'badge_first_drop'])
        at = lambda s: datetime.fromisoformat(s).replace(tzinfo=timezone.utc)
        chosen = {'2028-winter': {'id': 'badge_advent_2027', 'chosenAt': int(at('2028-02-27').timestamp() * 1000)}}
        valid = raid_api.sanitize_cosmetics({'unlocked': owned, 'souvenirs': chosen})['souvenirs']
        self.assertEqual(valid, chosen)
        self.assertTrue(raid_api.advent_cosmetic_available('badge_advent_2027', valid, at('2028-06-01')))
        self.assertFalse(raid_api.advent_cosmetic_available('badge_advent_2027', {}, at('2028-06-01')))
        self.assertTrue(raid_api.advent_cosmetic_available('trail_sparkler', {}, at('2028-06-01')))

    def test_annual_advent_receipt_timestamps_stay_paired_across_merge(self):
        ts = lambda iso: int(datetime.fromisoformat(iso).replace(tzinfo=timezone.utc).timestamp() * 1000)
        early, later = ts('2028-03-01T12:00:00'), ts('2028-03-02T12:00:00')
        local = {'claimed': True, 'claimedAt': early, 'rewardIds': ['title_bridge_builder'],
                 'rewardClaimedAt': {'title_bridge_builder': early, 'badge_first_drop': early}}
        remote = {'claimed': True, 'claimedAt': 1,
                  'rewardIds': ['badge_first_drop', 'ribbon_first_stream', 'title_bridge_builder'],
                  'rewardClaimedAt': {'badge_first_drop': 1, 'ribbon_first_stream': later, 'title_bridge_builder': later}}
        user = {'tg_id': 77, 'display_name': 'Игрок', 'username': 'player'}
        wrap = lambda day: {'advent': {'events': {'2028-03': {'days': {'1': day}}}}}
        for first, second in ((local, remote), (remote, local)):
            with self.subTest(first=first):
                merged = raid_api.merge_raid_profile(wrap(first), wrap(second), user, now_ms=5000)
                rec = merged['advent']['events']['2028-03']['days']['1']
                self.assertEqual(rec['claimedAt'], early)
                self.assertEqual(set(rec['rewardIds']), {'title_bridge_builder', 'badge_first_drop', 'ribbon_first_stream'})
                self.assertEqual(rec['rewardClaimedAt'], {'title_bridge_builder': early, 'ribbon_first_stream': later})
                # An older client omits new fields, but cannot erase their paired evidence.
                stale = raid_api.merge_raid_profile(merged, wrap({'claimed': True}), user, now_ms=6000)
                self.assertEqual(stale['advent']['events']['2028-03']['days']['1']['rewardClaimedAt'], rec['rewardClaimedAt'])
        for month, day, iso, expected in (
            ('2028-02', 25, '2028-03-04T23:59:59', 2028),
            ('2028-02', 25, '2028-03-05T00:00:00', 0),
            ('2027-12', 25, '2028-01-02T12:00:00', 0),
            ('2028-03', 9, '2028-03-08T23:59:59', 0),
        ):
            with self.subTest(month=month, iso=iso):
                self.assertEqual(raid_api._advent_claim_year(ts(iso), month, day), expected)
        invalid = wrap({'claimed': False, 'rewardIds': ['title_bridge_builder'],
                        'rewardClaimedAt': {'title_bridge_builder': early}})
        self.assertEqual(raid_api.sanitize_advent(invalid['advent'])['events']['2028-03']['days'], {})

    def test_merge_profile_is_monotonic(self):
        user = {'tg_id': 77, 'display_name': 'Игрок', 'username': 'player'}
        existing = {
            '_id': 77,
            'tg_id': 77,
            'class_levels': {'adventurer': 3, 'mage': 5, 'rogue': 2},
            'achievements_progress': {'1': 100, '10': 50},
            'classes_stats': {'mage': {'games': 4, 'kills': 120, 'best': [3200, 1500, 0]}},
            'class_configs': {'mage': {'race': 'Elf'}},
            'trophy_remaining': 12,
            'client_updated_at': 2000,
        }
        incoming = {
            'class_levels': {'adventurer': 1, 'mage': 2, 'paladin': 4},
            'achievements_progress': {'1': 20, '10': 100, '76': 100},
            'classes_stats': {'mage': {'games': 2, 'kills': 200, 'best': [1000, 4100, 900]}},
            'class_configs': {'paladin': {'race': 'Human'}},
            'trophy_remaining': 8,
            'client_updated_at': 3000,
        }
        merged = raid_api.merge_raid_profile(existing, incoming, user, now_ms=4000)
        self.assertEqual(merged['class_levels']['adventurer'], 3)
        self.assertEqual(merged['class_levels']['mage'], 5)
        self.assertEqual(merged['class_levels']['rogue'], 2)
        self.assertEqual(merged['class_levels']['paladin'], 4)
        self.assertEqual(merged['achievements_progress']['1'], 100)
        self.assertEqual(merged['achievements_progress']['10'], 100)
        self.assertEqual(merged['achievements_progress']['76'], 100)
        self.assertEqual(merged['classes_stats']['mage'], {'games': 4, 'kills': 200, 'best': [3200, 4100, 900]})
        self.assertEqual(merged['trophy_remaining'], 8)
        self.assertIn('mage', merged['class_configs'])
        self.assertIn('paladin', merged['class_configs'])

    def test_merge_active_runs_conflict_resolution_and_sanitization(self):
        user = {'tg_id': 77, 'display_name': 'Игрок', 'username': 'player'}
        existing = {
            '_id': 77,
            'tg_id': 77,
            'active_runs': {
                'classic': {'status': 'active', 'saved_at': 1000, 'history_id': 'run-1', 'turn': 45, 'raw': '{"t":45}'},
                'sprint': {'status': 'active', 'saved_at': 1500, 'history_id': 'spr-1', 'turn': 20, 'raw': '{"t":20}'},
                'pretzel': {'status': 'active', 'saved_at': 1000, 'history_id': 'prz-old', 'turn': 80, 'raw': '{"t":80}'},
            },
        }
        incoming = {
            'active_runs': {
                # Same run, higher turn wins
                'classic': {'status': 'active', 'saved_at': 900, 'history_id': 'run-1', 'turn': 70, 'raw': '{"t":70}'},
                # Same run, finished tombstone beats active
                'sprint': {'status': 'finished', 'saved_at': 1600, 'history_id': 'spr-1', 'turn': 25, 'raw': ''},
                # Different run, newer saved_at wins
                'pretzel': {'status': 'active', 'saved_at': 2000, 'history_id': 'prz-new', 'turn': 5, 'raw': '{"t":5}'},
                # Unknown mode and oversized blob are dropped cleanly
                'hacked': {'status': 'active', 'saved_at': 9999, 'history_id': 'x', 'turn': 1, 'raw': '{}'},
            },
        }
        merged = raid_api.merge_raid_profile(existing, incoming, user, now_ms=5000)
        ar = merged['active_runs']
        self.assertEqual(ar['classic']['turn'], 70)
        self.assertEqual(ar['classic']['raw'], '{"t":70}')
        self.assertEqual(ar['sprint']['status'], 'finished')
        self.assertEqual(ar['sprint']['raw'], '')
        self.assertEqual(ar['pretzel']['history_id'], 'prz-new')
        self.assertNotIn('hacked', ar)

        # Older active upload cannot resurrect an already-finished run with the same history_id
        merged2 = raid_api.merge_raid_profile(
            merged,
            {'active_runs': {'sprint': {'status': 'active', 'saved_at': 1700, 'history_id': 'spr-1', 'turn': 24, 'raw': '{"t":24}'}}},
            user,
            now_ms=5000,
        )
        self.assertEqual(merged2['active_runs']['sprint']['status'], 'finished')

        # Oversized raw payload (> 32 KB) is rejected
        oversized = raid_api.sanitize_active_runs({
            'classic': {'status': 'active', 'saved_at': 1000, 'history_id': 'big', 'turn': 1, 'raw': 'x' * (40 * 1024)},
        }, now_ms=5000)
        self.assertEqual(oversized, {})


class RaidHttpApiTests(AioHTTPTestCase):
    async def get_application(self):
        self.fake_db = make_fake_db()
        self.notified_feedback = []
        self.notified_attachments = []

        async def _notify(doc, attachment=None):
            self.notified_feedback.append(doc)
            self.notified_attachments.append(attachment)

        app = web.Application(client_max_size=25 * 1024 * 1024)
        raid_api.register_raid_routes(
            app,
            self.fake_db,
            bot_token=TEST_BOT_TOKEN,
            bot_username='ExpertRaidTestBot',
            feedback_notifier=_notify,
        )
        return app

    async def test_health_and_cors(self):
        resp = await self.client.get(
            '/api/raid/health',
            headers={'Origin': 'https://boozygrimm.github.io'},
        )
        self.assertEqual(resp.status, 200)
        self.assertEqual(resp.headers.get('Access-Control-Allow-Origin'), 'https://boozygrimm.github.io')
        data = await resp.json()
        self.assertTrue(data['ok'])

        # Android WebViewAssetLoader origin is also allowed
        apk_resp = await self.client.get(
            '/api/raid/health',
            headers={'Origin': 'https://appassets.androidplatform.net'},
        )
        self.assertEqual(apk_resp.status, 200)
        self.assertEqual(
            apk_resp.headers.get('Access-Control-Allow-Origin'),
            'https://appassets.androidplatform.net',
        )

        # Disallowed origin gets no ACAO header
        bad_resp = await self.client.get(
            '/api/raid/health',
            headers={'Origin': 'https://evil.example'},
        )
        self.assertIsNone(bad_resp.headers.get('Access-Control-Allow-Origin'))

    async def test_apk_auth_full_lifecycle_and_shared_profile(self):
        # 1. Android APK starts auth flow
        start_resp = await self.client.post(
            '/api/raid/auth/start',
            json={'device_label': 'Pixel 8'},
            headers={'Origin': 'https://appassets.androidplatform.net'},
        )
        self.assertEqual(start_resp.status, 200)
        start_data = await start_resp.json()
        self.assertTrue(start_data['ok'])
        nonce = start_data['nonce']
        poll_secret = start_data['poll_secret']
        self.assertEqual(
            start_data['bot_url'],
            f'https://t.me/ExpertRaidTestBot?start=raid_apk_{nonce}',
        )

        # 2. Poll before approval -> pending; wrong poll_secret -> 403
        bad_poll = await self.client.post(
            '/api/raid/auth/poll',
            json={'nonce': nonce, 'poll_secret': 'wrong_secret_1234567890'},
        )
        self.assertEqual(bad_poll.status, 403)

        pend_poll = await self.client.post(
            '/api/raid/auth/poll',
            json={'nonce': nonce, 'poll_secret': poll_secret},
        )
        self.assertEqual(pend_poll.status, 200)
        self.assertEqual((await pend_poll.json())['status'], 'pending')

        # 3. User approves in Telegram bot
        approved = await raid_api.approve_apk_auth_nonce(
            self.fake_db,
            nonce,
            {'tg_id': 901, 'display_name': 'Андроид Пилот', 'username': 'apk_pilot'},
        )
        self.assertTrue(approved)

        # Attacker with wrong poll_secret still gets 403 and cannot consume the approved nonce
        bad_poll2 = await self.client.post(
            '/api/raid/auth/poll',
            json={'nonce': nonce, 'poll_secret': 'wrong_secret_1234567890'},
        )
        self.assertEqual(bad_poll2.status, 403)

        # 4. Real APK polls and atomically claims Bearer token
        ok_poll = await self.client.post(
            '/api/raid/auth/poll',
            json={'nonce': nonce, 'poll_secret': poll_secret},
        )
        self.assertEqual(ok_poll.status, 200)
        ok_data = await ok_poll.json()
        self.assertEqual(ok_data['status'], 'approved')
        token = ok_data['token']
        self.assertTrue(token.startswith('raid_app_'))
        self.assertEqual(ok_data['user']['tg_id'], 901)

        # Second poll on the same nonce is rejected (one-time exchange)
        replay_poll = await self.client.post(
            '/api/raid/auth/poll',
            json={'nonce': nonce, 'poll_secret': poll_secret},
        )
        self.assertEqual(replay_poll.status, 410)

        # 5. Raw token is NEVER stored in MongoDB (only SHA-256 hash)
        raw_session = await self.fake_db.raid_app_sessions.find_one({'_id': token})
        self.assertIsNone(raw_session)

        # 6. Sync profile via Android Bearer token and verify Telegram TMA sees the exact same profile!
        apk_headers = {'Authorization': f'Bearer {token}'}
        sync_resp = await self.client.post(
            '/api/raid/profile/sync',
            headers=apk_headers,
            json={
                'class_levels': {'mage': 4},
                'achievements_progress': {'1': 100},
                'active_runs': {
                    'classic': {
                        'status': 'active',
                        'saved_at': 5000,
                        'history_id': 'apk-run-1',
                        'turn': 12,
                        'raw': '{"turn":12}',
                    },
                },
            },
        )
        self.assertEqual(sync_resp.status, 200)

        tma_headers = {'Authorization': 'tma ' + build_init_data(901, first_name='Андроид', last_name='Пилот', username='apk_pilot')}
        tg_prof_resp = await self.client.get('/api/raid/profile', headers=tma_headers)
        self.assertEqual(tg_prof_resp.status, 200)
        tg_prof = (await tg_prof_resp.json())['profile']
        self.assertEqual(tg_prof['class_levels']['mage'], 4)
        self.assertEqual(tg_prof['active_runs']['classic']['history_id'], 'apk-run-1')

        # 7. Submit run via Android Bearer token -> appears in global leaderboard
        run_resp = await self.client.post(
            '/api/raid/runs',
            headers=apk_headers,
            json={
                'history_id': 'apk-lb-1',
                'category': 1,
                'class_id': 'mage',
                'difficulty': 1,
                'score': 5500,
                'turn': 180,
                'kills': 90,
                'xp': 800,
                'gold': 900,
                'upgrade': 700,
                'won': False,
            },
        )
        self.assertEqual(run_resp.status, 200)
        self.assertEqual((await run_resp.json())['rank'], 1)

        # 8. Logout revokes Bearer token immediately
        logout_resp = await self.client.post('/api/raid/auth/logout', headers=apk_headers)
        self.assertEqual(logout_resp.status, 200)
        self.assertTrue((await logout_resp.json())['revoked'])

        after_logout = await self.client.get('/api/raid/profile', headers=apk_headers)
        self.assertEqual(after_logout.status, 401)

    async def test_in_app_feedback_works_for_guests_without_telegram_and_notifies_owner(self):
        # 1. Too short text is rejected with 400
        short_resp = await self.client.post(
            '/api/raid/feedback',
            json={'category': 'bug', 'text': 'hi'},
            headers={'Origin': 'https://appassets.androidplatform.net'},
        )
        self.assertEqual(short_resp.status, 400)

        # 2. Guest without Telegram submits bug report with optional 4PDA contact
        guest_resp = await self.client.post(
            '/api/raid/feedback',
            json={
                'category': 'bug',
                'text': 'На Pixel 8 не скрывается верхняя панель после сворачивания.',
                'contact': '4pda:ivan_raid',
                'build_id': '233b3b389099',
                'device_label': 'Pixel 8 · Android 14',
                'platform': 'android-direct',
            },
            headers={'Origin': 'https://appassets.androidplatform.net'},
        )
        self.assertEqual(guest_resp.status, 200)
        gdata = await guest_resp.json()
        self.assertTrue(gdata['ok'])
        # Feedback id is a unique non-sequential code, not a positional number.
        # A numeric string is reserved for legacy int ids (set_feedback_useful
        # matches both forms), so the fresh code must not look like a number.
        code = gdata['feedback_id']
        self.assertIsInstance(code, str)
        self.assertGreaterEqual(len(code), 8, 'feedback code must carry real entropy')
        self.assertFalse(code.isdigit(), 'numeric strings would collide with legacy int ids')
        self.assertNotEqual(code, '1')
        self.assertEqual(len(self.notified_feedback), 1)
        doc = self.notified_feedback[0]
        self.assertEqual(doc['user_id'], 0)
        self.assertEqual(doc['source'], 'raid_apk_guest')
        self.assertIn('4pda:ivan_raid', doc['display_name'])
        self.assertIn('Pixel 8', doc['text'])
        self.assertIn('233b3b389099', doc['text'])

        # 3. Signed-in TMA user submits idea -> stored under real tg_id
        tma_headers = {'Authorization': 'tma ' + build_init_data(555, first_name='Ольга', last_name='', username='olga')}
        tma_resp = await self.client.post(
            '/api/raid/feedback',
            headers=tma_headers,
            json={'category': 'idea', 'text': 'Добавьте ещё один скин для Мага!', 'platform': 'telegram'},
        )
        self.assertEqual(tma_resp.status, 200)
        self.assertEqual(len(self.notified_feedback), 2)
        self.assertEqual(self.notified_feedback[1]['user_id'], 555)
        self.assertEqual(self.notified_feedback[1]['source'], 'raid_tma')

    async def test_in_app_feedback_supports_screenshot_and_video_attachments(self):
        from aiohttp import FormData
        from handlers import feedback as fb_handler

        # 1. Multipart screenshot (PNG) succeeds and delivers photo bytes to notifier
        form_img = FormData()
        form_img.add_field('category', 'bug')
        form_img.add_field('text', 'Верхние кнопки накладываются на статус-бар.')
        form_img.add_field('platform', 'android-direct')
        form_img.add_field('file', b'\x89PNG\r\n\x1a\nfake-png-bytes', filename='screen.png', content_type='image/png')
        resp_img = await self.client.post('/api/raid/feedback', data=form_img)
        self.assertEqual(resp_img.status, 200)
        img_json = await resp_img.json()
        self.assertTrue(img_json['ok'])
        self.assertTrue(img_json['has_attachment'])
        self.assertEqual(self.notified_attachments[-1]['kind'], 'photo')
        self.assertEqual(self.notified_attachments[-1]['filename'], 'screen.png')
        self.assertIn('screen.png', self.notified_feedback[-1]['text'])

        # 2. Multipart video (MP4) succeeds and marks kind='video'
        form_vid = FormData()
        form_vid.add_field('category', 'bug')
        form_vid.add_field('text', 'Записал видео с багом анимации цепи.')
        form_vid.add_field('platform', 'android-direct')
        form_vid.add_field('file', b'\x00\x00\x00\x18ftypmp42fake-mp4', filename='clip.mp4', content_type='video/mp4')
        resp_vid = await self.client.post('/api/raid/feedback', data=form_vid)
        self.assertEqual(resp_vid.status, 200)
        self.assertEqual(self.notified_attachments[-1]['kind'], 'video')
        self.assertIn('clip.mp4', self.notified_feedback[-1]['text'])

        # 3. Unsupported attachment (.exe) is rejected with 400
        form_bad = FormData()
        form_bad.add_field('category', 'other')
        form_bad.add_field('text', 'Пытаюсь загрузить неподдерживаемый файл.')
        form_bad.add_field('file', b'MZfake-exe', filename='bad.exe', content_type='application/octet-stream')
        resp_bad = await self.client.post('/api/raid/feedback', data=form_bad)
        self.assertEqual(resp_bad.status, 400)
        self.assertEqual((await resp_bad.json())['error'], 'unsupported_attachment_type')

        # 4. Owner notification sends photo/video directly via Telegram Bot API
        fake_bot = SimpleNamespace(
            send_photo=AsyncMock(),
            send_video=AsyncMock(),
            send_document=AsyncMock(),
            send_message=AsyncMock(),
        )
        await fb_handler._notify_owner_new_feedback(
            fake_bot,
            self.notified_feedback[0],
            attachment=self.notified_attachments[0],
        )
        self.assertEqual(fake_bot.send_photo.await_count, 1)
        await fb_handler._notify_owner_new_feedback(
            fake_bot,
            self.notified_feedback[1],
            attachment=self.notified_attachments[1],
        )
        self.assertEqual(fake_bot.send_video.await_count, 1)

        # Preflight OPTIONS
        opt = await self.client.options(
            '/api/raid/runs',
            headers={'Origin': 'https://boozygrimm.github.io'},
        )
        self.assertEqual(opt.status, 204)
        self.assertEqual(opt.headers.get('Access-Control-Allow-Origin'), 'https://boozygrimm.github.io')

    async def test_profile_sync_backfill_runs_and_leaderboard_end_to_end(self):
        # Unauthorized requests fail cleanly
        unauth = await self.client.get('/api/raid/profile')
        self.assertEqual(unauth.status, 401)

        auth1 = {'Authorization': f'tma {build_init_data(101, first_name="Алиса", last_name="", username="alice")}'}
        auth2 = {'Authorization': f'tma {build_init_data(202, first_name="Боб", last_name="", username="bob")}'}

        # Initial empty profile
        p0 = await (await self.client.get('/api/raid/profile', headers=auth1)).json()
        self.assertTrue(p0['ok'])
        self.assertIsNone(p0['profile'])

        # Sync profile + backfill one historical run
        sync_resp = await self.client.post(
            '/api/raid/profile/sync',
            headers=auth1,
            json={
                'class_levels': {'adventurer': 2, 'mage': 3},
                'achievements_progress': {'1': 100, '76': 100},
                'trophy_remaining': 14,
                'client_updated_at': 1000,
                'backfill_runs': [
                    {
                        'id': 'alice-run-1', 'type': 1, 'classId': 'mage', 'difficulty': 1,
                        'score': 3500, 'turn': 180, 'kills': 60, 'xp': 600, 'gold': 700, 'upgrade': 500,
                    }
                ],
            },
        )
        self.assertEqual(sync_resp.status, 200)
        sync_data = await sync_resp.json()
        self.assertEqual(sync_data['backfill_imported'], 1)
        self.assertEqual(sync_data['profile']['class_levels']['mage'], 3)

        # Duplicate run submission is idempotent
        dup = await self.client.post(
            '/api/raid/runs',
            headers=auth1,
            json={
                'id': 'alice-run-1', 'type': 1, 'classId': 'mage', 'difficulty': 1,
                'score': 3500, 'turn': 180, 'kills': 60, 'xp': 600, 'gold': 700, 'upgrade': 500,
            },
        )
        dup_data = await dup.json()
        self.assertTrue(dup_data['duplicate'])
        self.assertGreaterEqual(dup_data['rank'], 1)

        # Second player posts a higher score
        bob_run = await self.client.post(
            '/api/raid/runs',
            headers=auth2,
            json={
                'id': 'bob-run-1', 'type': 1, 'classId': 'paladin', 'difficulty': 1,
                'score': 5200, 'turn': 250, 'kills': 110, 'xp': 900, 'gold': 1100, 'upgrade': 800, 'won': True,
            },
        )
        bob_data = await bob_run.json()
        self.assertEqual(bob_run.status, 200)
        self.assertFalse(bob_data['duplicate'])
        self.assertTrue(bob_data['is_new_best'])
        self.assertEqual(bob_data['rank'], 1)
        self.assertGreaterEqual(bob_data['total_players'], 2)

        # Bob posts a lower run — leaderboard keeps only Bob's best single run
        await self.client.post(
            '/api/raid/runs',
            headers=auth2,
            json={
                'id': 'bob-run-2', 'type': 1, 'classId': 'rogue', 'difficulty': 1,
                'score': 1200, 'turn': 70, 'kills': 20, 'xp': 200, 'gold': 300, 'upgrade': 200,
            },
        )

        # Both players remain in the mixed table; their actual ranks include all entries.
        lb = await (await self.client.get('/api/raid/leaderboard?category=1&limit=50', headers=auth1)).json()
        self.assertGreaterEqual(lb['total_players'], 2)
        self.assertEqual(lb['entries'][0]['display_name'], 'Боб')
        self.assertEqual(lb['entries'][0]['score'], 5200)
        alice = next(row for row in lb['entries'] if row['tg_id'] == 101)
        self.assertEqual(alice['display_name'], 'Алиса')
        self.assertTrue(alice['is_me'])
        self.assertEqual(lb['me']['rank'], alice['rank'])
        self.assertEqual(lb['me']['score'], 3500)

    async def test_active_runs_sync_round_trip_between_devices(self):
        auth = {'Authorization': 'tma ' + build_init_data(301, first_name='Пилот')}
        now_ms = int(time.time() * 1000)

        # Device 1 (Telegram) uploads an active Classic run
        r1 = await self.client.post(
            '/api/raid/profile/sync',
            headers=auth,
            json={
                'active_runs': {
                    'classic': {
                        'status': 'active',
                        'saved_at': now_ms,
                        'history_id': 'run-tg-1',
                        'turn': 42,
                        'raw': '{"format":"lunapark-raid-magitech-run","turn":42}',
                    },
                },
            },
        )
        self.assertEqual(r1.status, 200)

        # Device 2 (AyuGram) boots with empty active_runs and receives Device 1's Classic save
        r2 = await self.client.post('/api/raid/profile/sync', headers=auth, json={'active_runs': {}})
        d2 = await r2.json()
        self.assertEqual(r2.status, 200)
        self.assertEqual(d2['profile']['active_runs']['classic']['history_id'], 'run-tg-1')
        self.assertEqual(d2['profile']['active_runs']['classic']['turn'], 42)

        # Device 2 finishes the run and sends a finished tombstone
        r3 = await self.client.post(
            '/api/raid/profile/sync',
            headers=auth,
            json={
                'active_runs': {
                    'classic': {
                        'status': 'finished',
                        'saved_at': now_ms + 5000,
                        'history_id': 'run-tg-1',
                        'turn': 55,
                        'raw': '',
                    },
                },
            },
        )
        self.assertEqual(r3.status, 200)

        # Device 1 fetches profile and sees the finished tombstone
        r4 = await self.client.get('/api/raid/profile', headers=auth)
        d4 = await r4.json()
        self.assertEqual(d4['profile']['active_runs']['classic']['status'], 'finished')

    async def test_festive_unclaimed_checkpoint_and_collection_sync_between_devices(self):
        auth = {'Authorization': 'tma ' + build_init_data(311, first_name='Pilot')}
        now_ms = int(time.time() * 1000)
        items = [
            'fire_orb', 'fire_lantern', 'fire_ember', 'fire_anvil', 'fire_heart',
            'air_crystal', 'air_icicle', 'air_chime', 'air_spark', 'air_feather',
            'earth_cone', 'earth_lantern', 'earth_acorn', 'earth_leaf', 'earth_owl',
            'water_pearl', 'water_star', 'water_coral', 'water_shell', 'water_angler',
        ]
        hat = {'type': 'ornament', 'festiveGear': {'kind': 'hat', 'classId': 'adventurer'}}
        garland = {'type': 'ornament', 'festiveGear': {'kind': 'garland', 'classId': 'adventurer'}}
        # The server intentionally keeps run snapshots as size-limited opaque
        # blobs; client-side validation and resume are covered by the JS test.
        def checkpoint(board, saved_at):
            raw = json.dumps({'state': {'board': board, 'seasonalOrnamentsDroppedThisRun': 2}}, separators=(',', ':'))
            return {'classic': {'status': 'active', 'saved_at': saved_at, 'history_id': 'festive-run', 'turn': 42, 'raw': raw}}

        pending = checkpoint([hat, garland], now_ms)
        seasonal = {'events': {'2026_new_year': {'stage': 'active', 'items': items, 'pilotHats': [], 'mechGarlands': []}}, 'fortunes': {'unopened': 0}}
        first = await self.client.post('/api/raid/profile/sync', headers=auth, json={'active_runs': pending, 'seasonal': seasonal})
        self.assertEqual(first.status, 200)
        second = await self.client.post('/api/raid/profile/sync', headers=auth, json={'active_runs': {}})
        restored = (await second.json())['profile']
        self.assertEqual(restored['active_runs']['classic']['raw'], pending['classic']['raw'])
        self.assertEqual(restored['seasonal']['events']['2026_new_year']['pilotHats'], [])
        self.assertEqual(restored['seasonal']['events']['2026_new_year']['mechGarlands'], [])
        self.assertEqual(restored['seasonal']['fortunes']['unopened'], 0)

        # A pickup does not advance the turn: saved_at must select the updated
        # checkpoint, while the seasonal profile earns only the tapped hat.
        claimed = checkpoint([{'type': 'sword'}, garland], now_ms + 1000)
        seasonal['events']['2026_new_year']['pilotHats'] = ['adventurer']
        uploaded = await self.client.post('/api/raid/profile/sync', headers=auth, json={'active_runs': claimed, 'seasonal': seasonal})
        self.assertEqual(uploaded.status, 200)
        again = await self.client.get('/api/raid/profile', headers=auth)
        final = (await again.json())['profile']
        self.assertEqual(final['active_runs']['classic']['raw'], claimed['classic']['raw'])
        self.assertEqual(final['seasonal']['events']['2026_new_year']['pilotHats'], ['adventurer'])
        self.assertEqual(final['seasonal']['events']['2026_new_year']['mechGarlands'], [])
        self.assertEqual(final['seasonal']['fortunes']['unopened'], 0)


class RaidPublicBotHandlerTests(unittest.IsolatedAsyncioTestCase):
    async def test_raid_command_private_and_group(self):
        private_msg = SimpleNamespace(
            chat=SimpleNamespace(type='private', id=555),
            from_user=SimpleNamespace(id=555),
            bot=None,
            answer=AsyncMock(),
        )
        await raid_public.cmd_raid(private_msg)
        self.assertTrue(private_msg.answer.await_count == 1)
        text = private_msg.answer.await_args.args[0]
        markup = private_msg.answer.await_args.kwargs['reply_markup']
        self.assertIn('открытой бете', text)
        self.assertIn('облаке', text)
        self.assertIsNotNone(markup.inline_keyboard[0][0].web_app)
        launch_url = markup.inline_keyboard[0][0].web_app.url
        self.assertIn('telegram=1', launch_url)
        build_id = raid_public.raid_current_build_id()
        self.assertRegex(build_id, r'^[0-9a-f]{8,16}$')
        self.assertIn(f'v={build_id}', launch_url)

        group_msg = SimpleNamespace(
            chat=SimpleNamespace(type='supergroup', id=-100123),
            from_user=SimpleNamespace(id=555),
            bot=SimpleNamespace(get_me=AsyncMock(return_value=SimpleNamespace(username='expert_test_bot'))),
            answer=AsyncMock(),
        )
        await raid_public.cmd_raid(group_msg)
        group_markup = group_msg.answer.await_args.kwargs['reply_markup']
        self.assertEqual(group_markup.inline_keyboard[0][0].url, 'https://t.me/expert_test_bot?start=raid')

    async def test_raid_top_command_and_callback(self):
        fake_db = make_fake_db()
        await raid_api.upsert_raid_run(
            fake_db,
            {'tg_id': 10, 'display_name': 'Чемпион', 'username': 'champ'},
            {
                'history_id': 'c1', 'category': 1, 'class_id': 'mage', 'difficulty': 1,
                'class_config': {'classId': 'mage', 'race': 'Elf'},
                'score': 6400, 'turn': 300, 'kills': 130, 'xp': 1200, 'gold': 1100,
                'upgrade': 900, 'won': True, 'skills': [], 'pretzel': None, 'finished_at': 1_700_000_000_000,
            },
        )
        await raid_api.upsert_raid_run(
            fake_db,
            {'tg_id': 11, 'display_name': 'Новичок', 'username': ''},
            {
                'history_id': 'c2', 'category': 1, 'class_id': 'adventurer', 'difficulty': 1,
                'score': 6200, 'turn': 200, 'kills': 100, 'xp': 1000, 'gold': 900,
                'upgrade': 800, 'won': False, 'skills': [], 'pretzel': None, 'finished_at': 1_700_000_000_000,
            },
        )
        msg = SimpleNamespace(
            text='/raid_top',
            from_user=SimpleNamespace(id=10),
            answer=AsyncMock(),
        )
        with patch.object(raid_public, 'db', fake_db):
            await raid_public.cmd_raid_top(msg)
        out = msg.answer.await_args.args[0]
        self.assertIn('Чемпион', out)
        self.assertIn('6 400', out)
        self.assertIn('мех «Маг», ход 300', out)
        self.assertIn('мех «Авантюрист», ход 200', out)
        self.assertNotIn('Арканист', out)
        self.assertNotIn('Авангард', out)
        self.assertNotIn('Биохимик', out)  # class_config's race is a separate pilot
        self.assertIn('(ты)', out)
        markup = msg.answer.await_args.kwargs['reply_markup']
        self.assertEqual(len(markup.inline_keyboard), 3)
        self.assertEqual(len(markup.inline_keyboard[0]) + len(markup.inline_keyboard[1]), 6)
        self.assertEqual(markup.inline_keyboard[2][0].callback_data, 'raid_close')

        cb_msg = SimpleNamespace(edit_text=AsyncMock(), answer=AsyncMock())
        cb = SimpleNamespace(
            data='raid_top:4',
            from_user=SimpleNamespace(id=10),
            message=cb_msg,
            answer=AsyncMock(),
        )
        with patch.object(raid_public, 'db', fake_db):
            await raid_public.cb_raid_top(cb)
        self.assertIn('Спринт', cb_msg.edit_text.await_args.args[0])
        self.assertTrue(cb.answer.await_count == 1)

        # The inline top opened from /raid uses the same corrected labels.
        cb.data = 'raid_top:L1'
        with patch.object(raid_public, 'db', fake_db):
            await raid_public.cb_raid_top(cb)
        inline_out = cb_msg.edit_text.await_args.args[0]
        self.assertIn('мех «Маг», ход 300', inline_out)
        self.assertIn('мех «Авантюрист», ход 200', inline_out)
        self.assertEqual(cb.answer.await_count, 2)

    async def test_leaderboard_keeps_missing_mech_unknown_without_changing_runs(self):
        fake_db = make_fake_db()
        rows = [
            {'tg_id': 1, 'history_id': 'one', 'display_name': 'A', 'category': 1,
             'score': 900, 'turn': 22, 'created_at': 1, 'class_id': 'mage',
             'class_config': {'classId': 'mage', 'race': 'Elf'}},
            {'tg_id': 2, 'history_id': 'two', 'display_name': 'B', 'category': 1,
             'score': 800, 'turn': 21, 'created_at': 2, 'class_id': 'mage',
             'class_config': {'classId': 'mage', 'race': 'Changeling'}},
            {'tg_id': 3, 'history_id': 'three', 'display_name': 'C', 'category': 1,
             'score': 700, 'turn': 20, 'created_at': 3, 'class_id': 'future_mech'},
            {'tg_id': 4, 'history_id': 'four', 'display_name': 'D', 'category': 1,
             'score': 600, 'turn': 19, 'created_at': 4},
        ]
        await fake_db.raid_runs.insert_many(rows)
        before = await fake_db.raid_runs.find().sort('tg_id', 1).to_list(length=10)
        with patch.object(raid_api.raid_leaderboard_rivals, 'ensure_category_runs', AsyncMock(return_value=0)):
            board = await raid_api.fetch_leaderboard_data(fake_db, 1, limit=1, tg_id=4, now_ms=100)
            all_rows = await raid_api.fetch_leaderboard_data(fake_db, 1, limit=10, tg_id=4, now_ms=100)
        after = await fake_db.raid_runs.find().sort('tg_id', 1).to_list(length=10)
        self.assertEqual(before, after)
        self.assertEqual([(r['tg_id'], r['score']) for r in all_rows['entries']],
                         [(1, 900), (2, 800), (3, 700), (4, 600)])
        self.assertEqual([r['class_id'] for r in all_rows['entries']],
                         ['mage', 'mage', 'future_mech', None])
        self.assertEqual([r['class_config']['race'] for r in all_rows['entries'][:2]],
                         ['Elf', 'Changeling'])
        self.assertIsNone(board['me']['class_id'])
        self.assertEqual(board['me']['rank'], 4)
        ru = raid_public.format_leaderboard_html(board, lang='ru')
        en = raid_public.format_leaderboard_html(board, lang='en')
        self.assertIn('мех «Маг», ход 22', ru)
        self.assertIn('очк. (мех неизвестен)', ru)
        self.assertIn('mech Mage, turn 22', en)
        self.assertIn('pts (unknown mech)', en)
        full_ru = raid_public.format_leaderboard_html(all_rows, lang='ru')
        self.assertEqual(full_ru.count('мех «Маг»'), 2)
        self.assertEqual(full_ru.count('мех неизвестен'), 2)

    async def test_raid_launch_language_toggle_and_persistence(self):
        fake_db = make_fake_db()
        await raid_api.upsert_raid_run(
            fake_db,
            {'tg_id': 77, 'display_name': 'Ace', 'username': 'ace'},
            {
                'history_id': 'e1', 'category': 1, 'class_id': 'paladin', 'difficulty': 1,
                'score': 6400, 'turn': 300, 'kills': 130, 'xp': 1200, 'gold': 1100,
                'upgrade': 900, 'won': True, 'skills': [], 'pretzel': None, 'finished_at': 1_700_000_000_000,
            },
        )

        with patch.object(raid_public, 'db', fake_db), \
                patch('handlers.feedback.maybe_send_feedback_nudge', AsyncMock(return_value=False)):
            # 1. Default /raid opens in Russian with the RU/EN language toggle row
            msg = SimpleNamespace(
                chat=SimpleNamespace(type='private', id=77),
                from_user=SimpleNamespace(id=77),
                bot=None,
                answer=AsyncMock(),
            )
            await raid_public.cmd_raid(msg)
            ru_launch_text = msg.answer.await_args.args[0]
            self.assertIn('Android-приложение (APK)', ru_launch_text)
            self.assertIn('Web-OTA', ru_launch_text)
            markup = msg.answer.await_args.kwargs['reply_markup']
            self.assertEqual(len(markup.inline_keyboard), 5)
            self.assertEqual(markup.inline_keyboard[1][0].text, '📱 Скачать Android APK')
            self.assertEqual(markup.inline_keyboard[1][0].callback_data, 'raid_apk_dl')
            self.assertEqual(
                [b.callback_data for b in markup.inline_keyboard[3]],
                ['raid_lang:ru', 'raid_lang:en'],
            )
            self.assertIn('• 🇷🇺 Русский •', markup.inline_keyboard[3][0].text)
            self.assertEqual(markup.inline_keyboard[4][0].text, '❌ Закрыть')
            self.assertEqual(markup.inline_keyboard[4][0].callback_data, 'raid_close')
            self.assertNotIn('lang=', markup.inline_keyboard[0][0].web_app.url)

            # 2. Tapping EN translates the launcher in place, sets lang=en, and persists in DB
            cb_msg = SimpleNamespace(edit_text=AsyncMock(), answer=AsyncMock())
            cb_en = SimpleNamespace(
                data='raid_lang:en',
                from_user=SimpleNamespace(id=77),
                message=cb_msg,
                answer=AsyncMock(),
            )
            await raid_public.cb_raid_lang(cb_en)
            en_text = cb_msg.edit_text.await_args.args[0]
            en_markup = cb_msg.edit_text.await_args.kwargs['reply_markup']
            self.assertIn('RAID: Magic of Steel', en_text)
            self.assertIn('open beta', en_text)
            self.assertIn('Android app (APK)', en_text)
            self.assertEqual(en_markup.inline_keyboard[0][0].text, '⚔️ Play RAID: Magic of Steel')
            self.assertIn('lang=en', en_markup.inline_keyboard[0][0].web_app.url)
            self.assertEqual(en_markup.inline_keyboard[1][0].text, '📱 Download Android APK')
            self.assertEqual(en_markup.inline_keyboard[1][0].callback_data, 'raid_apk_dl')
            self.assertEqual(en_markup.inline_keyboard[2][0].text, '🏆 Global Leaderboard')
            self.assertIn('• 🇬🇧 English •', en_markup.inline_keyboard[3][1].text)
            self.assertEqual(en_markup.inline_keyboard[4][0].text, '❌ Close')
            self.assertEqual(en_markup.inline_keyboard[4][0].callback_data, 'raid_close')

            # 3. Subsequent /raid and /raid_top remember EN
            msg2 = SimpleNamespace(
                chat=SimpleNamespace(type='private', id=77),
                from_user=SimpleNamespace(id=77),
                bot=None,
                answer=AsyncMock(),
            )
            await raid_public.cmd_raid(msg2)
            self.assertIn('RAID: Magic of Steel', msg2.answer.await_args.args[0])
            self.assertIn('lang=en', msg2.answer.await_args.kwargs['reply_markup'].inline_keyboard[0][0].web_app.url)

            top_msg = SimpleNamespace(
                text='/raid_top',
                from_user=SimpleNamespace(id=77),
                answer=AsyncMock(),
            )
            await raid_public.cmd_raid_top(top_msg)
            top_out = top_msg.answer.await_args.args[0]
            self.assertIn('Global Leaderboard', top_out)
            self.assertIn('mech Paladin', top_out)
            self.assertIn('(you)', top_out)
            self.assertIn('6,400', top_out)

            # 4. Switching back to RU persists 'ru' and passes explicit lang=ru
            cb_ru = SimpleNamespace(
                data='raid_lang:ru',
                from_user=SimpleNamespace(id=77),
                message=cb_msg,
                answer=AsyncMock(),
            )
            await raid_public.cb_raid_lang(cb_ru)
            ru_text = cb_msg.edit_text.await_args.args[0]
            ru_markup = cb_msg.edit_text.await_args.kwargs['reply_markup']
            self.assertIn('RAID: Магия стали', ru_text)
            self.assertIn('lang=ru', ru_markup.inline_keyboard[0][0].web_app.url)
            self.assertIn('• 🇷🇺 Русский •', ru_markup.inline_keyboard[3][0].text)

    async def test_raid_lang_settings_upsert_uses_chat_scoped_key(self):
        # The settings collection carries a unique index on (setting, chat_id).
        # Upserting twice for the same user must not create a second document,
        # and legacy user_id-keyed docs must still be readable.
        fake_db = make_fake_db()
        with patch.object(raid_public, 'db', fake_db):
            await raid_public.set_user_raid_lang(123, 'en')
            await raid_public.set_user_raid_lang(123, 'ru')
            docs = await fake_db.settings.find({'setting': 'raid_lang'}).to_list(length=10)
            self.assertEqual(len(docs), 1)
            doc = docs[0]
            self.assertEqual(doc['chat_id'], 123)
            self.assertEqual(doc['value'], 'ru')
            self.assertEqual(await raid_public.get_user_raid_lang(123), 'ru')
            # A different chat keeps its own row; the unique index stays intact.
            await raid_public.set_user_raid_lang(456, 'en')
            docs = await fake_db.settings.find({'setting': 'raid_lang'}).to_list(length=10)
            self.assertEqual(len(docs), 2)
            self.assertEqual(await raid_public.get_user_raid_lang(456), 'en')
            # Legacy user_id-keyed documents (no chat_id) still resolve.
            await fake_db.settings.insert_one({'setting': 'raid_lang', 'user_id': 789, 'value': 'en'})
            self.assertEqual(await raid_public.get_user_raid_lang(789), 'en')

    async def test_raid_launcher_deletes_previous_bot_card_in_private_chat(self):
        fake_db = make_fake_db()
        bot = SimpleNamespace(delete_message=AsyncMock())
        with patch.object(raid_public, 'db', fake_db), \
                patch('handlers.feedback.maybe_send_feedback_nudge', AsyncMock(return_value=False)):
            msg1 = SimpleNamespace(
                chat=SimpleNamespace(type='private', id=88),
                from_user=SimpleNamespace(id=88),
                bot=bot,
                answer=AsyncMock(return_value=SimpleNamespace(message_id=101)),
            )
            await raid_public.cmd_raid(msg1)
            bot.delete_message.assert_not_awaited()

            msg2 = SimpleNamespace(
                chat=SimpleNamespace(type='private', id=88),
                from_user=SimpleNamespace(id=88),
                bot=bot,
                answer=AsyncMock(return_value=SimpleNamespace(message_id=202)),
            )
            await raid_public.cmd_raid(msg2)
            bot.delete_message.assert_awaited_once_with(chat_id=88, message_id=101)

            # Even if Telegram refuses to delete an already-deleted/old message, /raid still succeeds
            bot.delete_message.side_effect = RuntimeError('message to delete not found')
            msg3 = SimpleNamespace(
                chat=SimpleNamespace(type='private', id=88),
                from_user=SimpleNamespace(id=88),
                bot=bot,
                answer=AsyncMock(return_value=SimpleNamespace(message_id=303)),
            )
            await raid_public.cmd_raid(msg3)
            self.assertEqual(msg3.answer.await_count, 1)

    async def test_apk_bot_deeplink_approve_and_deny(self):
        fake_db = make_fake_db()
        with patch.object(raid_public, 'db', fake_db):
            # 1. Approve flow in RU
            c1 = await raid_api.create_apk_auth_nonce(fake_db, device_label='Samsung S24')
            msg1 = SimpleNamespace(
                chat=SimpleNamespace(type='private', id=501),
                from_user=SimpleNamespace(id=501, first_name='Макс', last_name='', username='max_raid'),
                text=f"/start raid_apk_{c1['nonce']}",
                answer=AsyncMock(),
            )
            await raid_public.cmd_start_raid_apk_deeplink(msg1)
            prompt_text = msg1.answer.await_args.args[0]
            prompt_markup = msg1.answer.await_args.kwargs['reply_markup']
            self.assertIn('Samsung S24', prompt_text)
            self.assertEqual(prompt_markup.inline_keyboard[0][0].callback_data, f"raid_apk_ok:{c1['nonce']}")
            self.assertEqual(prompt_markup.inline_keyboard[0][1].callback_data, f"raid_apk_no:{c1['nonce']}")

            cb_msg = SimpleNamespace(edit_text=AsyncMock())
            cb_ok = SimpleNamespace(
                data=f"raid_apk_ok:{c1['nonce']}",
                from_user=SimpleNamespace(id=501, first_name='Макс', last_name='', username='max_raid'),
                message=cb_msg,
                answer=AsyncMock(),
            )
            await raid_public.cb_raid_apk_approve(cb_ok)
            self.assertIn('Вход подтверждён', cb_msg.edit_text.await_args.args[0])

            poll_body, poll_status = await raid_api.poll_apk_auth_nonce(fake_db, c1['nonce'], c1['poll_secret'])
            self.assertEqual(poll_status, 200)
            self.assertEqual(poll_body['status'], 'approved')
            self.assertEqual(poll_body['user']['tg_id'], 501)

            # 2. Deny flow in EN
            await raid_public.set_user_raid_lang(502, 'en')
            c2 = await raid_api.create_apk_auth_nonce(fake_db, device_label='Xiaomi 14')
            msg2 = SimpleNamespace(
                chat=SimpleNamespace(type='private', id=502),
                from_user=SimpleNamespace(id=502, first_name='Jane', last_name='', username='jane'),
                text=f"/start raid_apk_{c2['nonce']}",
                answer=AsyncMock(),
            )
            await raid_public.cmd_start_raid_apk_deeplink(msg2)
            self.assertIn('Android App Login', msg2.answer.await_args.args[0])

            cb_msg2 = SimpleNamespace(edit_text=AsyncMock())
            cb_no = SimpleNamespace(
                data=f"raid_apk_no:{c2['nonce']}",
                from_user=SimpleNamespace(id=502, first_name='Jane', last_name='', username='jane'),
                message=cb_msg2,
                answer=AsyncMock(),
            )
            await raid_public.cb_raid_apk_deny(cb_no)
            self.assertIn('cancelled', cb_msg2.edit_text.await_args.args[0].lower())

            deny_body, deny_status = await raid_api.poll_apk_auth_nonce(fake_db, c2['nonce'], c2['poll_secret'])
            self.assertEqual(deny_status, 200)
            self.assertEqual(deny_body['status'], 'denied')

            # 3. Unknown / expired nonce shows clear message without crashing
            msg_bad = SimpleNamespace(
                chat=SimpleNamespace(type='private', id=501),
                from_user=SimpleNamespace(id=501),
                text='/start raid_apk_nonexistent_nonce_123456',
                answer=AsyncMock(),
            )
            await raid_public.cmd_start_raid_apk_deeplink(msg_bad)
            self.assertIn('устарела', msg_bad.answer.await_args.args[0])

    async def test_raid_apk_download_caches_file_id_and_handles_fallback(self):
        fake_db = make_fake_db()
        release_v1 = {
            'tag': 'apk-v1.1.0',
            'version': '1.1.0',
            'filename': 'raid-1.1.0-direct-release.apk',
            'download_url': 'https://github.com/boozygrimm/Expertbot/releases/download/apk-v1.1.0/raid-1.1.0-direct-release.apk',
            'release_url': 'https://github.com/boozygrimm/Expertbot/releases/tag/apk-v1.1.0',
            'size': 7_884_447,
        }
        # Asset picker prefers direct-release over store-release
        picked = raid_public._pick_direct_apk_asset([
            {'name': 'SHA256SUMS.txt', 'browser_download_url': 'https://example.com/SHA256SUMS.txt'},
            {'name': 'raid-1.1.0-store-release.apk', 'browser_download_url': 'https://example.com/store.apk'},
            {'name': 'raid-1.1.0-direct-release.apk', 'browser_download_url': 'https://example.com/direct.apk'},
        ])
        self.assertEqual(picked['name'], 'raid-1.1.0-direct-release.apk')

        bot_mock = SimpleNamespace(send_chat_action=AsyncMock())
        download_mock = AsyncMock(return_value=b'PK\x03\x04fake-apk-bytes')

        with patch.object(raid_public, 'db', fake_db), \
                patch.object(raid_public, 'fetch_latest_android_apk_info', AsyncMock(return_value=release_v1)), \
                patch.object(raid_public, 'download_apk_bytes', download_mock):
            # 1. Cold cache: downloads APK from GitHub, sends BufferedInputFile, caches Telegram file_id
            msg1 = SimpleNamespace(
                chat=SimpleNamespace(id=701),
                bot=bot_mock,
                answer=AsyncMock(),
                answer_document=AsyncMock(return_value=SimpleNamespace(document=SimpleNamespace(file_id='BQAC_CACHED_V1'))),
            )
            cb1 = SimpleNamespace(
                data='raid_apk_dl',
                from_user=SimpleNamespace(id=701),
                message=msg1,
                bot=bot_mock,
                answer=AsyncMock(),
            )
            await raid_public.cb_raid_apk_download(cb1)
            download_mock.assert_awaited_once_with(release_v1['download_url'])
            bot_mock.send_chat_action.assert_awaited_once_with(chat_id=701, action='upload_document')
            doc_arg = msg1.answer_document.await_args.kwargs['document']
            self.assertEqual(getattr(doc_arg, 'filename', None), 'raid-1.1.0-direct-release.apk')
            cap1 = msg1.answer_document.await_args.kwargs['caption']
            self.assertIn('Android v1.1.0', cap1)
            self.assertIn('7.5 МБ', cap1)
            self.assertIn('Войти через Telegram', cap1)
            mk1 = msg1.answer_document.await_args.kwargs['reply_markup']
            self.assertEqual(mk1.inline_keyboard[0][0].url, release_v1['release_url'])
            self.assertEqual(mk1.inline_keyboard[1][0].text, '❌ Закрыть')
            self.assertEqual(mk1.inline_keyboard[1][0].callback_data, 'raid_close')

            # 2. Warm cache (different user, EN locale): sends cached file_id instantly without re-downloading
            await raid_public.set_user_raid_lang(702, 'en')
            msg2 = SimpleNamespace(
                chat=SimpleNamespace(id=702),
                bot=bot_mock,
                answer=AsyncMock(),
                answer_document=AsyncMock(return_value=SimpleNamespace(document=SimpleNamespace(file_id='BQAC_CACHED_V1'))),
            )
            cb2 = SimpleNamespace(
                data='raid_apk_dl',
                from_user=SimpleNamespace(id=702),
                message=msg2,
                bot=bot_mock,
                answer=AsyncMock(),
            )
            await raid_public.cb_raid_apk_download(cb2)
            # download_apk_bytes was NOT called a second time
            self.assertEqual(download_mock.await_count, 1)
            self.assertEqual(msg2.answer_document.await_args.kwargs['document'], 'BQAC_CACHED_V1')
            cap2 = msg2.answer_document.await_args.kwargs['caption']
            self.assertIn('RAID: Magic of Steel — Android v1.1.0', cap2)
            self.assertIn('Sign in with Telegram', cap2)
            mk2 = msg2.answer_document.await_args.kwargs['reply_markup']
            self.assertEqual(mk2.inline_keyboard[1][0].text, '❌ Close')
            self.assertEqual(mk2.inline_keyboard[1][0].callback_data, 'raid_close')

        # 3. GitHub unavailable -> graceful fallback message with Releases URL button + Close button
        with patch.object(raid_public, 'db', fake_db), \
                patch.object(raid_public, 'fetch_latest_android_apk_info', AsyncMock(return_value=None)):
            msg3 = SimpleNamespace(
                chat=SimpleNamespace(id=701),
                bot=bot_mock,
                answer=AsyncMock(),
                answer_document=AsyncMock(),
            )
            cb3 = SimpleNamespace(
                data='raid_apk_dl',
                from_user=SimpleNamespace(id=701),
                message=msg3,
                bot=bot_mock,
                answer=AsyncMock(),
            )
            await raid_public.cb_raid_apk_download(cb3)
            msg3.answer_document.assert_not_awaited()
            fb_text = msg3.answer.await_args.args[0]
            fb_markup = msg3.answer.await_args.kwargs['reply_markup']
            self.assertIn('GitHub', fb_text)
            self.assertIn('releases/latest', fb_markup.inline_keyboard[0][0].url)
            self.assertEqual(fb_markup.inline_keyboard[1][0].callback_data, 'raid_close')

        # 4. Redirect lookup is preferred over REST API (avoids anonymous IP rate limits on Render)
        raid_public._APK_RELEASE_CACHE['fetched_at'] = 0.0
        raid_public._APK_RELEASE_CACHE['info'] = None
        api_fallback_mock = AsyncMock(return_value=None)
        with patch.object(raid_public, '_fetch_apk_info_via_redirect', AsyncMock(return_value=release_v1)) as redir_mock, \
                patch.object(raid_public, '_fetch_apk_info_via_api', api_fallback_mock):
            resolved = await raid_public.fetch_latest_android_apk_info(force=True)
            self.assertEqual(resolved['tag'], 'apk-v1.1.0')
            redir_mock.assert_awaited_once()
            api_fallback_mock.assert_not_awaited()

        # 5. Close callback deletes message (and strips keyboard if delete fails)
        close_msg = SimpleNamespace(delete=AsyncMock(), edit_reply_markup=AsyncMock())
        cb_close = SimpleNamespace(data='raid_close', message=close_msg, answer=AsyncMock())
        await raid_public.cb_raid_close(cb_close)
        close_msg.delete.assert_awaited_once()
        cb_close.answer.assert_awaited_once()

        old_msg = SimpleNamespace(
            delete=AsyncMock(side_effect=RuntimeError('message cannot be deleted')),
            edit_reply_markup=AsyncMock(),
        )
        await raid_public.cb_raid_close(SimpleNamespace(data='raid_close', message=old_msg, answer=AsyncMock()))
        old_msg.edit_reply_markup.assert_awaited_once_with(reply_markup=None)


class RaidDailyAndCosmeticsTests(AioHTTPTestCase):
    async def get_application(self):
        self.fake_db = make_fake_db()
        app = web.Application()
        raid_api.register_raid_routes(app, db_inst=self.fake_db, bot_token=TEST_BOT_TOKEN)
        return app

    async def test_cosmetics_and_advent_monotonic_merge_and_leaderboard_badges(self):
        u1 = build_init_data(901, first_name='Снег', last_name='Пилот', username='snowp')
        u2 = build_init_data(902, first_name='Мороз', last_name='Ас', username='frostace')

        # 1. User 901 syncs cosmetics & advent day 1 + 4
        r1 = await self.client.post(
            '/api/raid/profile/sync',
            headers={'X-Telegram-Init-Data': u1},
            json={
                'cosmetics': {
                    'unlocked': ['snow_garage', 'badge_snowflake', 'title_frost_scout'],
                    'equipped': {
                        'badge': 'badge_snowflake',
                        'title': 'title_frost_scout',
                        'snow': True,
                    },
                },
                'advent': {
                    'days': {
                        '1': {'bestScore': 3200, 'bestTurn': 65, 'won': False, 'completed': True, 'claimed': True, 'claimedAt': 1000},
                    },
                },
                'client_updated_at': 5000,
            },
        )
        self.assertEqual(r1.status, 200)
        d1 = await r1.json()
        self.assertIn('badge_snowflake', d1['profile']['cosmetics']['unlocked'])
        self.assertEqual(d1['profile']['cosmetics']['equipped']['badge'], 'badge_snowflake')
        self.assertTrue(d1['profile']['cosmetics']['equipped']['snow'])

        # 2. Second device with older state cannot erase unlocked cosmetics or day 1 claimed
        r2 = await self.client.post(
            '/api/raid/profile/sync',
            headers={'X-Telegram-Init-Data': u1},
            json={
                'cosmetics': {
                    'unlocked': ['ribbon_frost'],
                    'equipped': {'ribbon': 'ribbon_frost'},
                },
                'advent': {
                    'days': {
                        '1': {'bestScore': 1000, 'bestTurn': 52, 'claimed': False},
                        '3': {'bestScore': 9500, 'bestTurn': 100, 'won': True, 'claimed': True, 'claimedAt': 2000},
                    },
                },
                'client_updated_at': 4000,
            },
        )
        self.assertEqual(r2.status, 200)
        d2 = await r2.json()
        self.assertEqual(
            set(d2['profile']['cosmetics']['unlocked']),
            {'snow_garage', 'badge_snowflake', 'title_frost_scout', 'ribbon_frost'},
        )
        self.assertEqual(d2['profile']['cosmetics']['equipped']['badge'], 'badge_snowflake')
        # v2 keeps months apart; a flat v1 payload lands in December.
        legacy_days = d2['profile']['advent']['events']['2026-12']['days']
        self.assertEqual(legacy_days['1']['bestScore'], 3200)
        self.assertTrue(legacy_days['1']['claimed'])
        self.assertTrue(legacy_days['3']['won'])

        # 3. Daily Raid submit keeps BEST score per date and exposes badges in daily leaderboard
        today = raid_api.datetime.now(raid_api.timezone.utc).strftime('%Y-%m-%d')
        s1 = await self.client.post(
            '/api/raid/daily/submit',
            headers={'X-Telegram-Init-Data': u1},
            json={'daily_date': today, 'class_id': 'mage', 'score': 4200, 'turn': 78, 'kills': 24, 'won': False},
        )
        self.assertEqual(s1.status, 200)
        sd1 = await s1.json()
        self.assertTrue(sd1['is_new_best'])
        self.assertEqual(sd1['rank'], 1)

        # Lower score does NOT overwrite best
        s1_low = await self.client.post(
            '/api/raid/daily/submit',
            headers={'X-Telegram-Init-Data': u1},
            json={'daily_date': today, 'class_id': 'mage', 'score': 2100, 'turn': 55, 'kills': 12, 'won': False},
        )
        sd1_low = await s1_low.json()
        self.assertFalse(sd1_low['is_new_best'])
        self.assertEqual(sd1_low['best_score'], 4200)

        # User 902 beats 901 with a Sprint victory
        s2 = await self.client.post(
            '/api/raid/daily/submit',
            headers={'X-Telegram-Init-Data': u2},
            json={'daily_date': today, 'class_id': 'mage', 'score': 8900, 'turn': 100, 'kills': 61, 'won': True},
        )
        sd2 = await s2.json()
        self.assertEqual(sd2['rank'], 1)
        self.assertEqual(sd2['total_players'], 2)

        # Daily leaderboard shows 902 at #1, 901 at #2 WITH badge + title
        lb = await self.client.get(
            f'/api/raid/daily/leaderboard?date={today}',
            headers={'X-Telegram-Init-Data': u1},
        )
        self.assertEqual(lb.status, 200)
        lbd = await lb.json()
        self.assertEqual(len(lbd['entries']), 2)
        self.assertEqual(lbd['entries'][0]['tg_id'], 902)
        self.assertTrue(lbd['entries'][0]['won'])
        self.assertEqual(lbd['entries'][1]['tg_id'], 901)
        self.assertEqual(lbd['entries'][1]['badge'], 'badge_snowflake' if raid_api.advent_cosmetic_available('badge_snowflake', {}) else '')
        self.assertEqual(lbd['entries'][1]['title'], 'title_frost_scout' if raid_api.advent_cosmetic_available('title_frost_scout', {}) else '')
        self.assertEqual(lbd['me']['rank'], 2)

        # Global leaderboard also attaches badge + title
        await self.client.post(
            '/api/raid/runs',
            headers={'X-Telegram-Init-Data': u1},
            json={
                'history_id': 'badge-run-1',
                'category': 1,
                'class_id': 'mage',
                'difficulty': 1,
                'score': 5500,
                'turn': 90,
                'kills': 30,
                'xp': 120,
                'gold': 80,
                'upgrade': 10,
                'won': False,
                'skills': ['slash'],
                'finished_at': int(time.time() * 1000),
            },
        )
        glb = await self.client.get('/api/raid/leaderboard?category=1', headers={'X-Telegram-Init-Data': u1})
        glbd = await glb.json()
        self.assertEqual(glbd['entries'][0]['badge'], 'badge_snowflake' if raid_api.advent_cosmetic_available('badge_snowflake', {}) else '')
        self.assertEqual(glbd['entries'][0]['title'], 'title_frost_scout' if raid_api.advent_cosmetic_available('title_frost_scout', {}) else '')


    async def test_advent_months_merge_without_overwriting_each_other(self):
        u1 = build_init_data(901, first_name='Снег', last_name='Пилот', username='snowp')
        u2 = build_init_data(902, first_name='Мороз', last_name='Ас', username='frostace')
        # December progress from one device...
        r1 = await self.client.post(
            '/api/raid/profile/sync',
            headers={'X-Telegram-Init-Data': u1},
            json={
                'advent': {
                    'events': {
                        '2026-12': {'days': {'1': {'bestScore': 500, 'bestTurn': 60, 'completed': True, 'claimed': True, 'claimedAt': 1000}}},
                    },
                    'dailyBest': {},
                },
                'client_updated_at': 1000,
            },
        )
        self.assertEqual(r1.status, 200)
        # ...and January from another device that knows nothing about December.
        r2 = await self.client.post(
            '/api/raid/profile/sync',
            headers={'X-Telegram-Init-Data': u1},
            json={
                'advent': {
                    'events': {
                        '2027-01': {'days': {'5': {'bestScore': 7000, 'bestTurn': 90, 'won': True, 'claimed': True, 'claimedAt': 3000}}},
                    },
                    'dailyBest': {},
                },
                'client_updated_at': 2000,
            },
        )
        self.assertEqual(r2.status, 200)
        events = (await r2.json())['profile']['advent']['events']
        self.assertIn('2026-12', events)
        self.assertIn('2027-01', events)
        self.assertEqual(events['2026-12']['days']['1']['bestScore'], 500)
        self.assertTrue(events['2026-12']['days']['1']['claimed'])
        self.assertEqual(events['2027-01']['days']['5']['bestScore'], 7000)
        self.assertTrue(events['2027-01']['days']['5']['won'])


    async def test_advent_archive_profile_sync_exceeds_old_payload_and_month_limits(self):
        user = build_init_data(9902, first_name='Архив', username='archive')
        day = {'completed': True, 'claimed': True, 'bestScore': 12345, 'bestTurn': 50, 'claimedAt': 123456}
        months = {
            f'{2010 + i // 12:04d}-{i % 12 + 1:02d}': {'days': {str(d): day for d in range(1, 26)}}
            for i in range(130)
        }
        payload = {'advent': {'events': months, 'dailyBest': {}}}
        self.assertGreater(len(json.dumps(payload).encode()), raid_api.MAX_JSON_BODY_BYTES)
        response = await self.client.post('/api/raid/profile/sync', headers={'X-Telegram-Init-Data': user}, json=payload)
        self.assertEqual(response.status, 200)
        result = (await response.json())['profile']['advent']['events']
        self.assertEqual(len(result), 130)
        self.assertTrue(result['2010-01']['days']['1']['claimed'])
        self.assertTrue(result['2020-10']['days']['25']['claimed'])

    async def test_advent_souvenir_sync_and_leaderboards_respect_the_real_season(self):
        user = build_init_data(9901, first_name='Архив', username='archive')
        headers = {'X-Telegram-Init-Data': user}
        at = lambda iso: int(datetime.fromisoformat(iso).replace(tzinfo=timezone.utc).timestamp() * 1000)
        unlocked = ['badge_snowflake', 'title_ice_navigator', 'trail_sparkler'] + [f'badge_extra_{i}' for i in range(90)]
        equipped = {'badge': 'badge_snowflake', 'title': 'title_ice_navigator', 'trail': 'trail_sparkler'}
        later = {'2027-winter': {'id': 'title_ice_navigator', 'chosenAt': at('2027-03-02T10:00:00')}}
        earlier = {'2027-winter': {'id': 'badge_snowflake', 'chosenAt': at('2027-02-27T10:00:00')}}
        r1 = await self.client.post('/api/raid/profile/sync', headers=headers, json={
            'cosmetics': {'unlocked': unlocked, 'equipped': equipped, 'souvenirs': later}, 'client_updated_at': 1000,
        })
        self.assertEqual(r1.status, 200)
        self.assertEqual((await r1.json())['profile']['cosmetics']['souvenirs'], later)
        # A stale, older build sends no souvenir field and cannot erase a choice.
        r2 = await self.client.post('/api/raid/profile/sync', headers=headers, json={
            'cosmetics': {'unlocked': unlocked, 'equipped': equipped}, 'client_updated_at': 2000,
        })
        self.assertEqual((await r2.json())['profile']['cosmetics']['souvenirs'], later)
        # Two offline choices converge on the earliest, even from an older device.
        r3 = await self.client.post('/api/raid/profile/sync', headers=headers, json={
            'cosmetics': {'unlocked': unlocked, 'equipped': equipped, 'souvenirs': earlier}, 'client_updated_at': 500,
        })
        profile = (await r3.json())['profile']
        self.assertEqual(profile['cosmetics']['souvenirs'], earlier)
        self.assertEqual(len(profile['cosmetics']['unlocked']), len(unlocked))
        self.assertEqual(profile['cosmetics']['equipped']['title'], 'title_ice_navigator')

        today = datetime.now(timezone.utc).strftime('%Y-%m-%d')
        res = await self.client.post('/api/raid/daily/submit', headers=headers, json={
            'daily_date': today, 'class_id': 'mage', 'score': 4200, 'turn': 78, 'kills': 24, 'won': False,
        })
        self.assertEqual(res.status, 200)
        res = await self.client.post('/api/raid/runs', headers=headers, json={
            'history_id': 'archive-test', 'category': 1, 'class_id': 'mage', 'difficulty': 1,
            'score': 5500, 'turn': 90, 'kills': 30, 'xp': 120, 'gold': 80, 'upgrade': 10,
            'won': False, 'skills': ['slash'], 'finished_at': int(time.time() * 1000),
        })
        self.assertEqual(res.status, 200)
        actual = raid_api.advent_cosmetic_available
        for iso, expected_title in [
            ('2027-03-04', 'title_ice_navigator'), ('2027-03-05', ''),
            ('2027-12-01', ''), ('2028-01-01', 'title_ice_navigator'),
        ]:
            now = datetime.fromisoformat(iso).replace(tzinfo=timezone.utc)
            with self.subTest(date=iso), patch.object(raid_api, 'advent_cosmetic_available',
                                                       side_effect=lambda cid, souvenirs: actual(cid, souvenirs, now)):
                for path in ('/api/raid/leaderboard?category=1', f'/api/raid/daily/leaderboard?date={today}'):
                    board = await (await self.client.get(path, headers=headers)).json()
                    entry = board['entries'][0]
                    self.assertEqual(entry['badge'], 'badge_snowflake', path)
                    self.assertEqual(entry['title'], expected_title, path)
        saved = await self.fake_db.raid_profiles.find_one({'_id': 9901})
        self.assertEqual(saved['cosmetics']['equipped']['title'], 'title_ice_navigator', 'archive never mutates storage')

    async def test_annual_stamps_survive_old_sync_and_show_only_on_active_public_appearance(self):
        headers = {'X-Telegram-Init-Data': build_init_data(9905, first_name='Штамп', username='stamp')}
        at = lambda iso: int(datetime.fromisoformat(iso).replace(tzinfo=timezone.utc).timestamp() * 1000)
        badge, title, frame = 'badge_advent_2027', 'title_first_thaw', 'frame_first_thaw'
        keepsake = {'2028-winter': {'id': badge, 'chosenAt': at('2028-02-27T12:00:00')}}
        response = await self.client.post('/api/raid/profile/sync', headers=headers, json={
            'cosmetics': {'unlocked': [badge, title, frame], 'stamps': {badge: 2027, title: 2028, frame: 2028},
                'equipped': {'badge': badge, 'title': title, 'frames': {
                    'arena': {'id': frame, 'on': False}, 'hud': {'id': frame, 'on': True}}}, 'souvenirs': keepsake},
            'advent': {'events': {'2028-03': {'days': {'2': {'claimed': True,
                'claimedAt': at('2028-03-02T12:00:00'), 'rewardIds': [title],
                'rewardClaimedAt': {title: at('2028-03-02T12:00:00')}}}}}},
            'client_updated_at': 2000,
        })
        self.assertEqual(response.status, 200)
        old = await self.client.post('/api/raid/profile/sync', headers=headers, json={
            'cosmetics': {'unlocked': [title], 'equipped': {'title': title}},
            'advent': {'events': {'2028-03': {'days': {'2': {'claimed': True}}}}}, 'client_updated_at': 1000,
        })
        profile = (await old.json())['profile']
        self.assertEqual(profile['cosmetics']['stamps'], {badge: 2027, title: 2028, frame: 2028})
        self.assertEqual(profile['advent']['events']['2028-03']['days']['2']['rewardIds'], [title])
        self.assertEqual(profile['advent']['events']['2028-03']['days']['2']['rewardClaimedAt'],
                         {title: at('2028-03-02T12:00:00')})
        self.assertEqual(profile['cosmetics']['souvenirs'], keepsake)
        earlier = await self.client.post('/api/raid/profile/sync', headers=headers, json={
            'cosmetics': {'unlocked': [], 'stamps': {title: 2027, frame: 2026}}, 'client_updated_at': 500,
        })
        self.assertEqual((await earlier.json())['profile']['cosmetics']['stamps'][title], 2027)

        user = {'tg_id': 9905, 'display_name': 'Штамп', 'username': 'stamp'}
        await raid_api.upsert_daily_run(self.fake_db, user, {
            'daily_date': '2028-03-09', 'class_id': 'mage', 'score': 4200,
            'turn': 78, 'kills': 24, 'won': False, 'finished_at': at('2028-03-09T12:00:00'),
        }, rules='v3:double_boss')
        run = await self.client.post('/api/raid/runs', headers=headers, json={
            'history_id': 'stamp-test', 'category': 1, 'class_id': 'mage', 'difficulty': 1,
            'score': 5500, 'turn': 90, 'kills': 30, 'xp': 120, 'gold': 80, 'upgrade': 10,
            'won': False, 'skills': ['slash'], 'finished_at': int(time.time() * 1000),
        })
        self.assertEqual(run.status, 200)
        await self.fake_db.raid_challenges.insert_one({
            'challenge_id': 'stamp-weekly', 'week_key': raid_api._iso_week_key(),
            'challenger_tg_id': 9905, 'challenger_name': 'Штамп', 'target_tg_id': 9906,
            'target_history_id': 'rival-1', 'margin': 300, 'created_at': int(time.time() * 1000),
        })
        actual = raid_api.advent_cosmetic_available
        for iso, active in [('2028-03-15', True), ('2028-06-05', False), ('2029-03-01', True)]:
            now = datetime.fromisoformat(iso).replace(tzinfo=timezone.utc)
            with self.subTest(date=iso), patch.object(raid_api, 'advent_cosmetic_available',
                                                       side_effect=lambda cid, souvenirs: actual(cid, souvenirs, now)):
                for path in ('/api/raid/leaderboard?category=1',
                             '/api/raid/daily/v3/leaderboard?date=2028-03-09&daily_challenge=double_boss',
                             '/api/raid/challenges/leaderboard?week=current'):
                    board = await (await self.client.get(path, headers=headers)).json()
                    row = board['me']
                    self.assertEqual((row['badge'], row['badge_year']), (badge, 2027), path)
                    self.assertEqual((row['title'], row['title_year']), (title, 2027) if active else ('', 0), path)
                    self.assertEqual((row['frame'], row['frame_year']), (frame, 2028) if active else ('', 0), path)
        saved = await self.fake_db.raid_profiles.find_one({'_id': 9905})
        self.assertEqual(saved['cosmetics']['equipped']['frames']['hud']['id'], frame)
        self.assertEqual(saved['cosmetics']['stamps'][frame], 2028)

    async def test_summer_souvenir_survives_older_cloud_sync_and_filters_the_v3_top(self):
        headers = {'X-Telegram-Init-Data': build_init_data(9903, first_name='Лето', username='summer')}
        at = lambda iso: int(datetime.fromisoformat(iso).replace(tzinfo=timezone.utc).timestamp() * 1000)
        keepsake = {'2027-summer': {'id': 'title_horizon_watcher', 'chosenAt': at('2027-08-30T12:00:00')}}
        response = await self.client.post('/api/raid/profile/sync', headers=headers, json={
            'cosmetics': {
                'unlocked': ['title_horizon_watcher', 'badge_cloudline', 'frame_thunder_horizon'],
                'equipped': {'badge': 'badge_cloudline', 'title': 'title_horizon_watcher'},
                'souvenirs': keepsake,
            },
            'client_updated_at': 2000,
        })
        self.assertEqual(response.status, 200)
        self.assertEqual((await response.json())['profile']['cosmetics']['souvenirs'], keepsake)
        response = await self.client.post('/api/raid/profile/sync', headers=headers, json={
            'cosmetics': {'unlocked': ['badge_snowflake'], 'equipped': {}}, 'client_updated_at': 1000,
        })
        cos = (await response.json())['profile']['cosmetics']
        self.assertEqual(cos['souvenirs'], keepsake)
        self.assertTrue({'title_horizon_watcher', 'badge_cloudline', 'frame_thunder_horizon'} <= set(cos['unlocked']))

        user = {'tg_id': 9903, 'display_name': 'Лето', 'username': 'summer'}
        await raid_api.upsert_daily_run(self.fake_db, user, {
            'daily_date': '2027-08-25', 'class_id': 'mage', 'score': 4200,
            'turn': 78, 'kills': 24, 'won': False, 'finished_at': at('2027-08-25T12:00:00'),
        }, rules='v3:fast_double_boss')
        actual = raid_api.advent_cosmetic_available
        for iso, badge in [('2027-09-04T23:59:59', 'badge_cloudline'),
                           ('2027-09-05T00:00:00', ''),
                           ('2028-08-01T00:00:00', 'badge_cloudline')]:
            now = datetime.fromisoformat(iso).replace(tzinfo=timezone.utc)
            with self.subTest(date=iso), patch.object(raid_api, 'advent_cosmetic_available',
                                                       side_effect=lambda cid, souvenirs: actual(cid, souvenirs, now)):
                board = await (await self.client.get('/api/raid/daily/v3/leaderboard?date=2027-08-25&daily_challenge=fast_double_boss', headers=headers)).json()
                self.assertEqual(board['me']['badge'], badge)
                self.assertEqual(board['me']['title'], 'title_horizon_watcher')
        saved = await self.fake_db.raid_profiles.find_one({'_id': 9903})
        self.assertEqual(saved['cosmetics']['equipped']['badge'], 'badge_cloudline')
        self.assertEqual(saved['cosmetics']['souvenirs'], keepsake)


class RaidGuestCallsignResetTests(AioHTTPTestCase):
    async def get_application(self):
        self.fake_db = make_fake_db()
        app = web.Application()
        raid_api.register_raid_routes(app, db_inst=self.fake_db, bot_token=TEST_BOT_TOKEN)
        return app

    async def test_february_simultaneous_profile_syncs_union_every_card(self):
        # Force the two HTTP requests to read the very same revision before
        # either writes. A simple read/replace silently loses one response.
        class GatedProfiles:
            def __init__(self, collection, uid):
                self.collection, self.uid = collection, uid
                self.reads = 0
                self.ready = asyncio.Event()
            def __getattr__(self, name):
                return getattr(self.collection, name)
            async def find_one(self, query, *args, **kwargs):
                result = await self.collection.find_one(query, *args, **kwargs)
                if query == {'_id': self.uid} and not args and not kwargs and self.reads < 2:
                    self.reads += 1
                    if self.reads == 2:
                        self.ready.set()
                    await asyncio.wait_for(self.ready.wait(), 3)
                return result

        base = self.fake_db.raid_profiles
        box = 'val_water_shell_box'
        for uid, seeded in ((55510, False), (55511, True)):
            with self.subTest(existing_profile=seeded):
                headers = {'X-Telegram-Init-Data': build_init_data(uid, first_name='Два устройства')}
                if seeded:
                    # Exercise migration from a real old profile without a revision.
                    await base.insert_one({'_id': uid, 'tg_id': uid, 'display_name': 'Старый', 'username': ''})
                self.fake_db.raid_profiles = GatedProfiles(base, uid)
                a = {'version': 1, 'years': {'2027': {'stage': 'active', 'collected': [box, 'val_fire_rose'],
                     'cards': ['val_card_19'], 'shownCards': ['val_card_19']}}}
                b = {'version': 1, 'years': {'2027': {'stage': 'active', 'collected': [box, 'val_air_bird'],
                     'cards': ['val_card_29'], 'shownCards': ['val_card_29']}}}
                responses = await asyncio.gather(*(
                    self.client.post('/api/raid/profile/sync', headers=headers, json={'valentine': progress})
                    for progress in (a, b)
                ))
                self.assertEqual([response.status for response in responses], [200, 200])
                self.assertEqual(self.fake_db.raid_profiles.reads, 2)
                stored = await base.find_one({'_id': uid})
                bucket = stored['valentine']['years']['2027']
                self.assertEqual(set(bucket['collected']), {box, 'val_fire_rose', 'val_air_bird'})
                self.assertEqual(set(bucket['cards']), {'val_card_19', 'val_card_29'})
                self.assertEqual(set(bucket['shownCards']), {'val_card_19', 'val_card_29'})
                self.assertRegex(stored['_raid_revision'], r'^[0-9a-f]{32}$')
                self.assertNotIn('_raid_revision', raid_api._public_profile_view(stored))
        self.fake_db.raid_profiles = base

    async def test_concurrent_name_edit_is_not_reverted_by_profile_union(self):
        uid = 55514
        headers = {'X-Telegram-Init-Data': build_init_data(uid, first_name='Имя')}
        self.assertEqual((await self.client.post('/api/raid/profile/sync', headers=headers, json={})).status, 200)
        base = self.fake_db.raid_profiles
        class GatedReplace:
            def __init__(self, collection):
                self.collection = collection
                self.entered, self.release = asyncio.Event(), asyncio.Event()
                self.blocked = False
            def __getattr__(self, name):
                return getattr(self.collection, name)
            async def replace_one(self, query, *args, **kwargs):
                if query.get('_id') == uid and not self.blocked:
                    self.blocked = True
                    self.entered.set()
                    await asyncio.wait_for(self.release.wait(), 3)
                return await self.collection.replace_one(query, *args, **kwargs)
        gated = GatedReplace(base)
        self.fake_db.raid_profiles = gated
        try:
            sync = asyncio.create_task(self.client.post('/api/raid/profile/sync', headers=headers,
                                     json={'class_levels': {'mage': 2}}))
            await asyncio.wait_for(gated.entered.wait(), 3)
            rename = await self.client.post('/api/raid/profile/name', headers=headers, json={'display_name': 'Железный Кот'})
            self.assertEqual(rename.status, 200)
            gated.release.set()
            response = await sync
            self.assertEqual(response.status, 200)
            profile = (await response.json())['profile']
            self.assertEqual(profile['display_name'], 'Железный Кот')
            self.assertTrue(profile['custom_name'])
            self.assertEqual(profile['class_levels']['mage'], 2)
        finally:
            gated.release.set()
            self.fake_db.raid_profiles = base

    async def test_inflight_guest_sync_cannot_resurrect_profile_after_link(self):
        for seeded in (False, True):
            with self.subTest(existing_profile=seeded):
                registration = await (await self.client.post('/api/raid/guest/register', json={})).json()
                guest_id, token = registration['user']['tg_id'], registration['token']
                guest_headers = {'Authorization': f'Bearer {token}'}
                target_headers = {'X-Telegram-Init-Data': build_init_data(55600 + seeded)}
                if seeded:
                    self.assertEqual((await self.client.post('/api/raid/profile/sync', headers=guest_headers, json={})).status, 200)
                base = self.fake_db.raid_profiles
                class GateRead:
                    def __init__(self, coll):
                        self.coll = coll
                        self.entered, self.release = asyncio.Event(), asyncio.Event()
                        self.blocked = False
                    def __getattr__(self, name):
                        return getattr(self.coll, name)
                    async def find_one(self, query, *args, **kwargs):
                        doc = await self.coll.find_one(query, *args, **kwargs)
                        # Authentication uses a projection; block the later sync
                        # read after it already captured the old document/absence.
                        if query == {'_id': guest_id} and not args and not kwargs and not self.blocked:
                            self.blocked = True
                            self.entered.set()
                            await asyncio.wait_for(self.release.wait(), 5)
                        return doc
                gate = GateRead(base)
                self.fake_db.raid_profiles = gate
                try:
                    progress = {'version': 1, 'years': {'2027': {'stage': 'artifact_found', 'collected': []}}}
                    sync = asyncio.create_task(self.client.post('/api/raid/profile/sync', headers=guest_headers, json={'valentine': progress}))
                    await asyncio.wait_for(gate.entered.wait(), 5)
                    link = await self.client.post('/api/raid/guest/merge', headers=target_headers, json={'guest_token': token})
                    self.assertEqual(link.status, 200)
                    gate.release.set()
                    response = await sync
                    self.assertEqual(response.status, 503, 'the caller must retain and retry the unsaved local progress')
                    closed = await base.find_one({'_id': guest_id})
                    self.assertTrue(closed['_raid_closed'])
                    self.assertNotIn('valentine', closed)
                    self.assertEqual((await self.client.get('/api/raid/profile', headers=guest_headers)).status, 401)
                finally:
                    gate.release.set()
                    self.fake_db.raid_profiles = base

    async def test_inflight_sync_cannot_undo_explicit_profile_reset(self):
        for seeded in (False, True):
            uid = 55610 + seeded
            headers = {'X-Telegram-Init-Data': build_init_data(uid)}
            if seeded:
                self.assertEqual((await self.client.post('/api/raid/profile/sync', headers=headers, json={})).status, 200)
            base = self.fake_db.raid_profiles
            class GateRead:
                def __init__(self, coll):
                    self.coll = coll
                    self.entered, self.release = asyncio.Event(), asyncio.Event()
                    self.blocked = False
                def __getattr__(self, name):
                    return getattr(self.coll, name)
                async def find_one(self, query, *args, **kwargs):
                    doc = await self.coll.find_one(query, *args, **kwargs)
                    if query == {'_id': uid} and not args and not kwargs and not self.blocked:
                        self.blocked = True
                        self.entered.set()
                        await asyncio.wait_for(self.release.wait(), 5)
                    return doc
            gate = GateRead(base)
            self.fake_db.raid_profiles = gate
            try:
                progress = {'version': 1, 'years': {'2027': {'stage': 'artifact_found', 'collected': []}}}
                stale = asyncio.create_task(self.client.post('/api/raid/profile/sync', headers=headers, json={'valentine': progress}))
                await asyncio.wait_for(gate.entered.wait(), 5)
                reset = await self.client.post('/api/raid/profile/reset', headers=headers, json={'confirm': True})
                self.assertEqual(reset.status, 200)
                empty = await self.client.get('/api/raid/profile', headers=headers)
                self.assertIsNone((await empty.json())['profile'])
                # A fresh sync may create the new profile before the old one
                # resumes; the reset epoch still distinguishes them.
                fresh = await self.client.post('/api/raid/profile/sync', headers=headers, json={})
                self.assertEqual(fresh.status, 200)
                gate.release.set()
                self.assertEqual((await stale).status, 503)
                stored = await base.find_one({'_id': uid})
                self.assertNotIn('valentine', stored)
                self.assertNotIn('_raid_reset_epoch', raid_api._public_profile_view(stored))
            finally:
                gate.release.set()
                self.fake_db.raid_profiles = base

    async def test_february_guest_write_during_link_is_merged_before_guest_deletion(self):
        registration = await (await self.client.post('/api/raid/guest/register', json={})).json()
        guest_id, token = registration['user']['tg_id'], registration['token']
        guest_headers = {'Authorization': f'Bearer {token}'}
        target_headers = {'X-Telegram-Init-Data': build_init_data(55512, first_name='Пилот')}
        box = 'val_water_shell_box'
        progress = lambda cards: {'version': 1, 'years': {'2027': {'stage': 'active', 'collected': [box], 'cards': cards}}}
        self.assertEqual((await self.client.post('/api/raid/profile/sync', headers=guest_headers,
                         json={'valentine': progress(['val_card_19'])})).status, 200)
        base = self.fake_db.raid_profiles
        class GatedDeletion:
            def __init__(self, collection):
                self.collection = collection
                self.entered, self.release = asyncio.Event(), asyncio.Event()
                self.blocked = False
            def __getattr__(self, name):
                return getattr(self.collection, name)
            async def replace_one(self, query, replacement, *args, **kwargs):
                if query.get('_id') == guest_id and replacement.get('_raid_closed') and not self.blocked:
                    self.blocked = True
                    self.entered.set()
                    await asyncio.wait_for(self.release.wait(), 3)
                return await self.collection.replace_one(query, replacement, *args, **kwargs)
        gated = GatedDeletion(base)
        self.fake_db.raid_profiles = gated
        try:
            merging = asyncio.create_task(self.client.post('/api/raid/guest/merge', headers=target_headers, json={'guest_token': token}))
            await asyncio.wait_for(gated.entered.wait(), 3)
            later = await self.client.post('/api/raid/profile/sync', headers=guest_headers,
                                           json={'valentine': progress(['val_card_29'])})
            self.assertEqual(later.status, 200)
            gated.release.set()
            response = await merging
            self.assertEqual(response.status, 200)
            target = await base.find_one({'_id': 55512})
            self.assertEqual(set(target['valentine']['years']['2027']['cards']), {'val_card_19', 'val_card_29'})
            marker = await base.find_one({'_id': guest_id})
            self.assertTrue(marker['_raid_closed'])
            self.assertNotIn('valentine', marker)
            self.assertEqual((await self.client.get('/api/raid/profile', headers=guest_headers)).status, 401)
        finally:
            gated.release.set()
            self.fake_db.raid_profiles = base

    async def test_request_authorized_before_reset_cannot_restore_progress_or_callsign(self):
        # Gate body reading, i.e. after authentication but before the first
        # profile read. The reset may already be followed by a new sync.
        for i, (path, body) in enumerate((
            ('/api/raid/profile/sync', {'valentine': {'version': 1, 'years': {
                '2027': {'stage': 'artifact_found', 'collected': []},
            }}}),
            ('/api/raid/profile/name', {'display_name': 'Старое имя'}),
        )):
            uid = 55710 + i
            headers = {'X-Telegram-Init-Data': build_init_data(uid)}
            self.assertEqual((await self.client.post('/api/raid/profile/sync', headers=headers, json={})).status, 200)
            entered, release = asyncio.Event(), asyncio.Event()
            read_body = raid_api._read_json_body
            blocked = False

            async def gated_body(request, *args, **kwargs):
                nonlocal blocked
                if request.path == path and not blocked:
                    blocked = True
                    entered.set()
                    await asyncio.wait_for(release.wait(), 5)
                return await read_body(request, *args, **kwargs)

            with patch.object(raid_api, '_read_json_body', gated_body):
                stale = asyncio.create_task(self.client.post(path, headers=headers, json=body))
                try:
                    await asyncio.wait_for(entered.wait(), 5)
                    self.assertEqual((await self.client.post('/api/raid/profile/reset', headers=headers,
                                                           json={'confirm': True})).status, 200)
                    self.assertEqual((await self.client.post('/api/raid/profile/sync', headers=headers, json={})).status, 200)
                    release.set()
                    self.assertEqual((await stale).status, 503)
                    saved = await self.fake_db.raid_profiles.find_one({'_id': uid})
                    self.assertNotIn('valentine', saved)
                    self.assertFalse(saved.get('custom_name', False))
                finally:
                    release.set()
                    if not stale.done():
                        await stale

    async def test_guest_link_resumes_after_closing_profile_before_receipt(self):
        registration = await (await self.client.post('/api/raid/guest/register', json={})).json()
        guest_id, token = registration['user']['tg_id'], registration['token']
        guest_headers = {'Authorization': f'Bearer {token}'}
        target_headers = {'X-Telegram-Init-Data': build_init_data(55712)}
        other_headers = {'X-Telegram-Init-Data': build_init_data(55713)}
        await self.fake_db.raid_runs.insert_one({'tg_id': guest_id, 'history_id': 'before-close', 'score': 10})
        with patch.object(raid_api, '_mark_guest_sessions_linked', new=AsyncMock(side_effect=RuntimeError('simulated crash'))):
            failed = await self.client.post('/api/raid/guest/merge', headers=target_headers, json={'guest_token': token})
        self.assertGreaterEqual(failed.status, 500)
        self.assertTrue((await self.fake_db.raid_profiles.find_one({'_id': guest_id}))['_raid_closed'])
        self.assertEqual((await self.client.get('/api/raid/profile', headers=guest_headers)).status, 401)
        # An already-authorized request can finish during the lost response.
        await self.fake_db.raid_runs.insert_one({'tg_id': guest_id, 'history_id': 'late-run', 'score': 20})
        wrong = await self.client.post('/api/raid/guest/merge', headers=other_headers, json={'guest_token': token})
        self.assertEqual(wrong.status, 400)
        retried = await self.client.post('/api/raid/guest/merge', headers=target_headers, json={'guest_token': token})
        self.assertEqual(retried.status, 200)
        self.assertEqual(await self.fake_db.raid_runs.count_documents({'tg_id': guest_id}), 0)
        self.assertEqual(await self.fake_db.raid_runs.count_documents({'tg_id': 55712}), 2)
        self.assertTrue((await (await self.client.post('/api/raid/guest/merge', headers=target_headers,
                                                       json={'guest_token': token})).json()).get('already_linked'))

    async def test_guest_link_rejects_unidentifiable_records_without_closing_the_guest(self):
        for i, collection in enumerate(('raid_runs', 'raid_daily_runs', 'raid_challenges')):
            registration = await (await self.client.post('/api/raid/guest/register', json={})).json()
            guest_id, token = registration['user']['tg_id'], registration['token']
            guest_headers = {'Authorization': f'Bearer {token}'}
            target_headers = {'X-Telegram-Init-Data': build_init_data(55720 + i)}
            doc = {'challenger_tg_id': guest_id, 'target_tg_id': 91234} if collection == 'raid_challenges' else {'tg_id': guest_id, 'score': 10}
            coll = getattr(self.fake_db, collection)
            await coll.insert_one(doc)
            response = await self.client.post('/api/raid/guest/merge', headers=target_headers, json={'guest_token': token})
            self.assertEqual(response.status, 409)
            self.assertEqual((await response.json())['error'], 'guest_record_conflict')
            self.assertEqual(await coll.count_documents({'_id': doc['_id']}), 1)
            self.assertEqual((await self.client.get('/api/raid/profile', headers=guest_headers)).status, 200)
            marker = await self.fake_db.raid_profiles.find_one({'_id': guest_id})
            self.assertFalse(marker and marker.get('_raid_closed'))

    async def test_guest_link_retry_after_lost_response_is_idempotent_and_token_cannot_authenticate(self):
        registration = await (await self.client.post('/api/raid/guest/register', json={})).json()
        token = registration['token']
        guest_headers = {'Authorization': f'Bearer {token}'}
        headers = {'X-Telegram-Init-Data': build_init_data(55621)}
        other_headers = {'X-Telegram-Init-Data': build_init_data(55622)}
        self.assertEqual((await self.client.post('/api/raid/profile/sync', headers=guest_headers, json={'class_levels': {'mage': 3}})).status, 200)
        first = await self.client.post('/api/raid/guest/merge', headers=headers, json={'guest_token': token})
        self.assertEqual(first.status, 200)
        # Retrying the same operation after a dropped HTTP response is safe;
        # the old token must not regain normal guest access or work for a
        # different Telegram user.
        second = await self.client.post('/api/raid/guest/merge', headers=headers, json={'guest_token': token})
        self.assertEqual(second.status, 200)
        self.assertTrue((await second.json()).get('already_linked'))
        self.assertEqual((await self.client.get('/api/raid/profile', headers=guest_headers)).status, 401)
        wrong_target = await self.client.post('/api/raid/guest/merge', headers=other_headers, json={'guest_token': token})
        self.assertEqual(wrong_target.status, 400)
        target = await self.fake_db.raid_profiles.find_one({'_id': 55621})
        self.assertEqual(target['class_levels']['mage'], 3)

    async def test_guest_link_retries_after_partial_run_copy_failure_without_erasing_records(self):
        registration = await (await self.client.post('/api/raid/guest/register', json={})).json()
        guest_id, token = registration['user']['tg_id'], registration['token']
        guest_headers = {'Authorization': f'Bearer {token}'}
        headers = {'X-Telegram-Init-Data': build_init_data(55623)}
        base = self.fake_db.raid_runs
        await base.insert_many([
            {'tg_id': guest_id, 'history_id': 'guest-first', 'category': 1, 'score': 100},
            {'tg_id': guest_id, 'history_id': 'guest-second', 'category': 1, 'score': 200},
        ])
        class FailSecondCopy:
            def __init__(self, coll): self.coll = coll
            def __getattr__(self, name): return getattr(self.coll, name)
            async def insert_one(self, doc, *args, **kwargs):
                if doc.get('tg_id') == 55623 and doc.get('history_id') == 'guest-second':
                    raise RuntimeError('temporary storage failure')
                return await self.coll.insert_one(doc, *args, **kwargs)
        self.fake_db.raid_runs = FailSecondCopy(base)
        try:
            failed = await self.client.post('/api/raid/guest/merge', headers=headers, json={'guest_token': token})
            self.assertGreaterEqual(failed.status, 500)
            self.assertIsNotNone(await base.find_one({'tg_id': guest_id, 'history_id': 'guest-second'}))
            self.assertIsNotNone(await base.find_one({'tg_id': 55623, 'history_id': 'guest-first'}))
            self.assertEqual((await self.client.get('/api/raid/profile', headers=guest_headers)).status, 200)
        finally:
            self.fake_db.raid_runs = base
        resumed = await self.client.post('/api/raid/guest/merge', headers=headers, json={'guest_token': token})
        self.assertEqual(resumed.status, 200)
        self.assertEqual(await base.count_documents({'tg_id': 55623}), 2)
        self.assertEqual(await base.count_documents({'tg_id': guest_id}), 0)

    async def test_guest_link_does_not_drop_records_after_the_old_page_limits(self):
        registration = await (await self.client.post('/api/raid/guest/register', json={})).json()
        guest_id, token = registration['user']['tg_id'], registration['token']
        headers = {'X-Telegram-Init-Data': build_init_data(55624)}
        await self.fake_db.raid_runs.insert_many([
            {'tg_id': guest_id, 'history_id': f'guest-run-{i:04}', 'category': 1, 'score': 100}
            for i in range(501)
        ])
        await self.fake_db.raid_challenges.insert_many([
            {'challenger_tg_id': guest_id, 'target_tg_id': 90000 + i, 'target_history_id': f'challenge-{i:04}'}
            for i in range(201)
        ])
        result = await self.client.post('/api/raid/guest/merge', headers=headers, json={'guest_token': token})
        self.assertEqual(result.status, 200)
        self.assertEqual(await self.fake_db.raid_runs.count_documents({'tg_id': 55624}), 501)
        self.assertEqual(await self.fake_db.raid_challenges.count_documents({'challenger_tg_id': 55624}), 201)
        self.assertEqual(await self.fake_db.raid_runs.count_documents({'tg_id': guest_id}), 0)
        self.assertEqual(await self.fake_db.raid_challenges.count_documents({'challenger_tg_id': guest_id}), 0)

    async def test_february_guest_link_refuses_to_discard_unknown_or_oversized_progress(self):
        registration = await (await self.client.post('/api/raid/guest/register', json={})).json()
        guest_id, token = registration['user']['tg_id'], registration['token']
        guest_headers = {'Authorization': f'Bearer {token}'}
        target_headers = {'X-Telegram-Init-Data': build_init_data(55513, first_name='Пилот')}
        # Two valid 128-ID documents cannot be truncated into one 128-ID
        # document. The guest profile and token remain available for recovery.
        ids = [f'val_unknown_{i:03}' for i in range(128)]
        source = {'version': 1, 'years': {'2027': {'stage': 'none', 'collected': ['val_extra'], 'cards': []}}}
        target = {'version': 1, 'years': {'2027': {'stage': 'none', 'collected': ids, 'cards': []}}}
        for headers, progress in ((guest_headers, source), (target_headers, target)):
            self.assertEqual((await self.client.post('/api/raid/profile/sync', headers=headers,
                             json={'valentine': progress})).status, 200)
        rejected = await self.client.post('/api/raid/guest/merge', headers=target_headers, json={'guest_token': token})
        self.assertEqual(rejected.status, 400)
        self.assertEqual((await rejected.json())['error'], 'guest_valentine_conflict')
        self.assertIsNotNone(await self.fake_db.raid_profiles.find_one({'_id': guest_id}))
        self.assertEqual((await self.client.get('/api/raid/profile', headers=guest_headers)).status, 200)
        # A future-version target cannot be overwritten and the guest must not
        # be deleted while the server cannot understand how to merge them.
        future = {'version': 2, 'years': {'2027': {'new_field': 7}}}
        await self.fake_db.raid_profiles.update_one({'_id': 55513}, {'$set': {'valentine': future}})
        rejected = await self.client.post('/api/raid/guest/merge', headers=target_headers, json={'guest_token': token})
        self.assertEqual((await rejected.json())['error'], 'guest_valentine_conflict')
        self.assertIsNotNone(await self.fake_db.raid_profiles.find_one({'_id': guest_id}))
        self.assertEqual((await self.fake_db.raid_profiles.find_one({'_id': 55513}))['valentine'], future)

    async def test_february_guest_cloud_union_and_old_client_preserve_progress(self):
        registration = await (await self.client.post('/api/raid/guest/register', json={})).json()
        guest_token = registration['token']
        guest_headers = {'Authorization': f'Bearer {guest_token}'}
        target_headers = {'X-Telegram-Init-Data': build_init_data(55503, first_name='Пилот', username='february')}
        box = 'val_water_shell_box'
        guest = {'version': 1, 'years': {'2027': {'stage': 'active', 'collected': [box, 'val_fire_rose'],
                 'cards': ['val_card_19'], 'shownCards': ['val_card_19'], 'unknownGuest': {'keep': 1}}}}
        target = {'version': 1, 'years': {'2027': {'stage': 'surprise_pending', 'collected': [box, 'val_water_mirror'],
                  'cards': ['val_card_29'], 'shownCards': ['val_card_29'], 'unknownTarget': 2}, '2028': {'stage': 'artifact_found', 'collected': []}}}
        for headers, progress in [(guest_headers, guest), (target_headers, target)]:
            response = await self.client.post('/api/raid/profile/sync', headers=headers, json={'valentine': progress})
            self.assertEqual(response.status, 200)
        response = await self.client.post('/api/raid/guest/merge', headers=target_headers, json={'guest_token': guest_token})
        self.assertEqual(response.status, 200)
        response = await self.client.get('/api/raid/profile', headers=target_headers)
        merged = (await response.json())['profile']['valentine']
        self.assertEqual(merged['years']['2027']['stage'], 'active')
        self.assertEqual(set(merged['years']['2027']['collected']), {box, 'val_fire_rose', 'val_water_mirror'})
        self.assertEqual(set(merged['years']['2027']['cards']), {'val_card_19', 'val_card_29'})
        self.assertEqual(set(merged['years']['2027']['shownCards']), {'val_card_19', 'val_card_29'})
        self.assertEqual(merged['years']['2027']['unknownGuest'], {'keep': 1})
        self.assertEqual(merged['years']['2027']['unknownTarget'], 2)
        self.assertIn('2028', merged['years'])
        # An older client sends no February field and cannot erase progress.
        response = await self.client.post('/api/raid/profile/sync', headers=target_headers, json={'class_levels': {'mage': 2}})
        self.assertEqual((await response.json())['profile']['valentine'], merged)
        # A malformed/future input is rejected, not silently acknowledged and
        # marked synced while the user's local copy never made it to the cloud.
        for payload in ({'valentine': {'version': 2, 'years': {}}},
                        {'valentine': {'version': 1, 'years': {'2027': {'stage': 'active', 'collected': []}}}},
                        {'valentine': {'version': 1, 'years': {'2027': {'stage': 'none', 'collected': [], 'unknownTarget': 99}}}}):
            response = await self.client.post('/api/raid/profile/sync', headers=target_headers, json=payload)
            self.assertEqual(response.status, 409)
            self.assertEqual((await response.json())['error'], 'valentine_conflict')
            self.assertEqual((await self.fake_db.raid_profiles.find_one({'_id': 55503}))['valentine'], merged)
        # If an updated server encounters an unknown future save, keep its
        # original bytes/data rather than writing the v1 client's empty state.
        future = {'version': 2, 'years': {'2027': {'new_field': 7}}}
        await self.fake_db.raid_profiles.update_one({'_id': 55503}, {'$set': {'valentine': future}})
        response = await self.client.post('/api/raid/profile/sync', headers=target_headers, json={'valentine': guest})
        self.assertEqual(response.status, 409)
        self.assertEqual((await response.json())['error'], 'valentine_conflict')
        stored = await self.fake_db.raid_profiles.find_one({'_id': 55503})
        self.assertEqual(stored['valentine'], future)

    async def test_annual_advent_guest_cloud_merge_keeps_individual_receipts_and_souvenir(self):
        registration = await (await self.client.post('/api/raid/guest/register', json={})).json()
        guest_token = registration['token']
        guest_headers = {'Authorization': f'Bearer {guest_token}'}
        target_headers = {'X-Telegram-Init-Data': build_init_data(55502, first_name='Пилот', username='annual')}
        ts = lambda iso: int(datetime.fromisoformat(iso).replace(tzinfo=timezone.utc).timestamp() * 1000)
        claim_at = ts('2028-03-01T12:00:00')
        badge, undated, title = 'badge_advent_2027', 'badge_first_drop', 'title_bridge_builder'
        souvenir = {'2028-winter': {'id': badge, 'chosenAt': ts('2028-02-27T12:00:00')}}
        guest = await self.client.post('/api/raid/profile/sync', headers=guest_headers, json={
            'cosmetics': {'unlocked': [badge, undated], 'stamps': {badge: 2027}, 'souvenirs': souvenir},
            'advent': {'events': {'2028-03': {'days': {'1': {'claimed': True, 'claimedAt': 1,
                'rewardIds': [undated], 'rewardClaimedAt': {undated: 1}}}}}},
        })
        self.assertEqual(guest.status, 200)
        target = await self.client.post('/api/raid/profile/sync', headers=target_headers, json={
            'cosmetics': {'unlocked': [title], 'stamps': {title: 2028}},
            'advent': {'events': {'2028-03': {'days': {'1': {'claimed': True, 'claimedAt': claim_at,
                'rewardIds': [title], 'rewardClaimedAt': {title: claim_at, undated: claim_at}}}}}},
        })
        self.assertEqual(target.status, 200)
        merge = await self.client.post('/api/raid/guest/merge', headers=target_headers, json={'guest_token': guest_token})
        self.assertEqual(merge.status, 200)
        response = await self.client.get('/api/raid/profile', headers=target_headers)
        self.assertEqual(response.status, 200)
        profile = (await response.json())['profile']
        self.assertEqual(set(profile['cosmetics']['unlocked']), {badge, undated, title})
        self.assertEqual(profile['cosmetics']['souvenirs'], souvenir)
        self.assertEqual(profile['cosmetics']['stamps'], {badge: 2027, title: 2028})
        rec = profile['advent']['events']['2028-03']['days']['1']
        self.assertEqual(rec['claimedAt'], claim_at)
        self.assertEqual(set(rec['rewardIds']), {undated, title})
        self.assertEqual(rec['rewardClaimedAt'], {title: claim_at})

    async def test_guest_register_callsign_merge_and_reset(self):
        # 1. Anonymous guest registration (no Telegram)
        reg = await self.client.post('/api/raid/guest/register', json={'device_label': 'Pixel 8'})
        self.assertEqual(reg.status, 200)
        reg_d = await reg.json()
        self.assertTrue(reg_d['ok'])
        guest_token = reg_d['token']
        guest_id = reg_d['user']['tg_id']
        self.assertLess(guest_id, 0)
        self.assertTrue(reg_d['user']['is_guest'])
        self.assertRegex(reg_d['user']['display_name'], r'^Пилот #\d{4}$')
        g_hdr = {'Authorization': f'Bearer {guest_token}'}

        # 2. Guest submits global run & daily run and appears in both leaderboards
        today = raid_api.datetime.now(raid_api.timezone.utc).strftime('%Y-%m-%d')
        run_resp = await self.client.post(
            '/api/raid/runs',
            headers=g_hdr,
            json={
                'history_id': 'guest-run-1',
                'category': 1,
                'class_id': 'adventurer',
                'difficulty': 1,
                'score': 4321,
                'turn': 65,
                'kills': 18,
                'xp': 100,
                'gold': 60,
                'upgrade': 7,
                'won': False,
                'skills': ['slash'],
                'finished_at': int(time.time() * 1000),
            },
        )
        self.assertEqual(run_resp.status, 200)
        daily_resp = await self.client.post(
            '/api/raid/daily/submit',
            headers=g_hdr,
            json={'daily_date': today, 'class_id': 'adventurer', 'score': 3100, 'turn': 54, 'kills': 15, 'won': False},
        )
        self.assertEqual(daily_resp.status, 200)

        # 3. Callsign validation & update reflects in global and daily leaderboards
        bad_name = await self.client.post('/api/raid/profile/name', headers=g_hdr, json={'display_name': 'A'})
        self.assertEqual(bad_name.status, 400)
        ok_name = await self.client.post('/api/raid/profile/name', headers=g_hdr, json={'display_name': '  Железный Кот  '})
        self.assertEqual(ok_name.status, 200)
        self.assertEqual((await ok_name.json())['display_name'], 'Железный Кот')

        lb = await (await self.client.get('/api/raid/leaderboard?category=1', headers=g_hdr)).json()
        self.assertEqual(lb['entries'][0]['display_name'], 'Железный Кот')
        self.assertTrue(lb['entries'][0]['is_me'])
        dlb = await (await self.client.get(f'/api/raid/daily/leaderboard?date={today}', headers=g_hdr)).json()
        self.assertEqual(dlb['entries'][0]['display_name'], 'Железный Кот')
        self.assertTrue(dlb['entries'][0]['is_me'])

        # 4. Merge guest runs into Telegram user -> no duplicate entries
        tg_hdr = {'X-Telegram-Init-Data': build_init_data(55501, first_name='Ольга', username='olga')}
        merge_r = await self.client.post('/api/raid/guest/merge', headers=tg_hdr, json={'guest_token': guest_token})
        self.assertEqual(merge_r.status, 200)
        merge_d = await merge_r.json()
        self.assertEqual(merge_d['merged_runs'], 1)
        self.assertEqual(merge_d['merged_daily'], 1)

        lb2 = await (await self.client.get('/api/raid/leaderboard?category=1', headers=tg_hdr)).json()
        self.assertGreaterEqual(lb2['total_players'], 1)
        self.assertEqual(lb2['me']['tg_id'], 55501)
        self.assertTrue(lb2['me']['is_me'])
        self.assertNotIn(guest_id, [row['tg_id'] for row in lb2['entries']])

        # Old guest token is revoked after merge
        old_g = await self.client.get('/api/raid/profile', headers=g_hdr)
        self.assertEqual(old_g.status, 401)

        # 5. Profile reset requires confirm=True and wipes profile & leaderboard records
        no_conf = await self.client.post('/api/raid/profile/reset', headers=tg_hdr, json={})
        self.assertEqual(no_conf.status, 400)
        reset_r = await self.client.post('/api/raid/profile/reset', headers=tg_hdr, json={'confirm': True})
        self.assertEqual(reset_r.status, 200)
        self.assertTrue((await reset_r.json())['deleted'])

        lb3 = await (await self.client.get('/api/raid/leaderboard?category=1', headers=tg_hdr)).json()
        self.assertIsNone(lb3['me'])
        self.assertNotIn(55501, [row['tg_id'] for row in lb3['entries']])

        # Guest reset also revokes the guest session token
        reg2 = await (await self.client.post('/api/raid/guest/register', json={})).json()
        g2_hdr = {'Authorization': f"Bearer {reg2['token']}"}
        reset_g = await self.client.post('/api/raid/profile/reset', headers=g2_hdr, json={'confirm': True})
        self.assertEqual(reset_g.status, 200)
        self.assertTrue((await reset_g.json())['was_guest'])
        after_g = await self.client.get('/api/raid/profile', headers=g2_hdr)
        self.assertEqual(after_g.status, 401)


class RaidBeerChallengesTests(AioHTTPTestCase):
    async def get_application(self):
        self.fake_db = make_fake_db()
        app = web.Application()
        raid_api.register_raid_routes(app, db_inst=self.fake_db, bot_token=TEST_BOT_TOKEN)
        return app

    async def test_beer_challenge_full_lifecycle_weekly_ranking_notices_and_rewards(self):
        h_alice = {'X-Telegram-Init-Data': build_init_data(71001, first_name='Алиса', username='alice')}
        h_bob = {'X-Telegram-Init-Data': build_init_data(71002, first_name='Боб', username='bob')}
        h_carl = {'X-Telegram-Init-Data': build_init_data(71003, first_name='Карл', username='carl')}
        h_dan = {'X-Telegram-Init-Data': build_init_data(71004, first_name='Дан', username='dan')}

        # 1. Alice & Carl post seeded runs with class_config & special_roster
        r_a = await self.client.post('/api/raid/runs', headers=h_alice, json={
            'history_id': 'run-alice-1',
            'category': 1,
            'class_id': 'mage',
            'difficulty': 1,
            'score': 2400,
            'turn': 48,
            'kills': 30,
            'xp': 900,
            'gold': 400,
            'upgrade': 200,
            'seed': 123456789,
            'region': 'air',
            'class_config': {'race': 'Elf', 'perks': ['Cunning'], 'flaws': ['Frail'], 'replacements': ['teleport', None]},
            'special_roster': [7, 14, 3, 29],
        })
        self.assertEqual(r_a.status, 200)

        r_c = await self.client.post('/api/raid/runs', headers=h_carl, json={
            'history_id': 'run-carl-1',
            'category': 1,
            'class_id': 'warrior',
            'difficulty': 1,
            'score': 1800,
            'turn': 35,
            'kills': 22,
            'xp': 700,
            'gold': 300,
            'upgrade': 150,
            'seed': 987654321,
            'region': 'fire',
            'special_roster': [2, 11, 20],
        })
        self.assertEqual(r_c.status, 200)

        # Global leaderboard exposes seed, region, class_config, special_roster & challengeable flag
        lb = await (await self.client.get('/api/raid/leaderboard?category=1', headers=h_bob)).json()
        self.assertGreaterEqual(len(lb['entries']), 2)
        alice_row = next(row for row in lb['entries'] if row['tg_id'] == 71001)
        self.assertEqual(alice_row['seed'], 123456789)
        self.assertEqual(alice_row['region'], 'air')
        self.assertEqual(alice_row['special_roster'], [7, 14, 3, 29])
        self.assertEqual(alice_row['class_config']['race'], 'Elf')
        self.assertTrue(alice_row['challengeable'])
        self.assertEqual(alice_row['beaten_count'], 0)

        # Self-challenge rejected
        self_r = await self.client.post('/api/raid/challenges/submit', headers=h_alice, json={
            'target_tg_id': 71001,
            'target_history_id': 'run-alice-1',
            'score': 3000,
            'turn': 55,
        })
        self.assertEqual(self_r.status, 400)
        self.assertEqual((await self_r.json())['error'], 'self_challenge')

        # Attempt that fails to beat target returns beaten=False and does not pollute weekly table
        loss_r = await self.client.post('/api/raid/challenges/submit', headers=h_bob, json={
            'target_tg_id': 71001,
            'target_history_id': 'run-alice-1',
            'score': 2400,
            'turn': 50,
        })
        self.assertEqual(loss_r.status, 200)
        self.assertFalse((await loss_r.json())['beaten'])

        # 2. Bob beats Alice's run -> counts once, does NOT insert Bob into raid_runs
        win1 = await self.client.post('/api/raid/challenges/submit', headers=h_bob, json={
            'target_tg_id': 71001,
            'target_history_id': 'run-alice-1',
            'score': 3100,
            'turn': 62,
            'kills': 40,
        })
        self.assertEqual(win1.status, 200)
        w1d = await win1.json()
        self.assertTrue(w1d['beaten'])
        self.assertFalse(w1d['already_beaten'])
        self.assertEqual(w1d['margin'], 700)

        # Re-beating the exact same run is idempotent (already_beaten=True, no extra win)
        win1_dup = await self.client.post('/api/raid/challenges/submit', headers=h_bob, json={
            'target_tg_id': 71001,
            'target_history_id': 'run-alice-1',
            'score': 3900,
            'turn': 70,
        })
        self.assertEqual(win1_dup.status, 200)
        self.assertTrue((await win1_dup.json())['already_beaten'])

        # Bob also beats Carl's run -> 2 wins total; Dan beats Alice -> 1 win
        await self.client.post('/api/raid/challenges/submit', headers=h_bob, json={
            'target_tg_id': 71003,
            'target_history_id': 'run-carl-1',
            'score': 2100,
            'turn': 44,
        })
        await self.client.post('/api/raid/challenges/submit', headers=h_dan, json={
            'target_tg_id': 71001,
            'target_history_id': 'run-alice-1',
            'score': 2600,
            'turn': 52,
        })

        # Challenge attempts never add Bob/Dan to the mixed global leaderboard.
        lb_after = await (await self.client.get('/api/raid/leaderboard?category=1', headers=h_bob)).json()
        ids = {row['tg_id'] for row in lb_after['entries']}
        self.assertTrue({71001, 71003}.issubset(ids))
        self.assertTrue({71002, 71004}.isdisjoint(ids))
        alice_after = next(row for row in lb_after['entries'] if row['tg_id'] == 71001)
        self.assertEqual(alice_after['beaten_count'], 2)
        self.assertTrue(alice_after['beaten_by_me'])

        # Weekly challenge leaderboard ranks Bob #1 (2 wins), Dan #2 (1 win)
        clb = await (await self.client.get('/api/raid/challenges/leaderboard?week=current', headers=h_bob)).json()
        self.assertTrue(clb['ok'])
        self.assertEqual(len(clb['entries']), 2)
        self.assertEqual(clb['entries'][0]['tg_id'], 71002)
        self.assertEqual(clb['entries'][0]['wins'], 2)
        self.assertEqual(clb['entries'][0]['total_margin'], 1000)
        self.assertEqual(clb['entries'][1]['tg_id'], 71004)
        self.assertEqual(clb['entries'][1]['wins'], 1)

        # 3. Alice receives in-game challenge notices via profile and can acknowledge them
        prof = await (await self.client.get('/api/raid/profile', headers=h_alice)).json()
        self.assertEqual(len(prof['challenge_notices']), 2)
        ack_r = await self.client.post('/api/raid/challenges/ack', headers=h_alice, json={
            'ids': [n['id'] for n in prof['challenge_notices']],
        })
        self.assertEqual(ack_r.status, 200)
        self.assertEqual((await ack_r.json())['acked'], 2)
        prof2 = await (await self.client.get('/api/raid/profile', headers=h_alice)).json()
        self.assertEqual(len(prof2['challenge_notices']), 0)

        # 4. Previous-week Top-3 earns weekly combat mech frames (beer_gold / beer_silver / beer_bronze)
        prev_week = raid_api._prev_iso_week_key()
        await self.fake_db.raid_challenges.insert_many([
            {'challenge_id': 'pw-1', 'week_key': prev_week, 'challenger_tg_id': 71002, 'challenger_name': 'Боб', 'target_tg_id': 71001, 'target_history_id': 'prev-a', 'margin': 500, 'created_at': 100},
            {'challenge_id': 'pw-2', 'week_key': prev_week, 'challenger_tg_id': 71002, 'challenger_name': 'Боб', 'target_tg_id': 71003, 'target_history_id': 'prev-b', 'margin': 300, 'created_at': 200},
            {'challenge_id': 'pw-3', 'week_key': prev_week, 'challenger_tg_id': 71004, 'challenger_name': 'Дан', 'target_tg_id': 71001, 'target_history_id': 'prev-c', 'margin': 900, 'created_at': 300},
            {'challenge_id': 'pw-4', 'week_key': prev_week, 'challenger_tg_id': 71003, 'challenger_name': 'Карл', 'target_tg_id': 71001, 'target_history_id': 'prev-d', 'margin': 200, 'created_at': 400},
        ])
        bob_prof = await (await self.client.get('/api/raid/profile', headers=h_bob)).json()
        dan_prof = await (await self.client.get('/api/raid/profile', headers=h_dan)).json()
        carl_prof = await (await self.client.get('/api/raid/profile', headers=h_carl)).json()
        alice_prof = await (await self.client.get('/api/raid/profile', headers=h_alice)).json()
        self.assertEqual(bob_prof['beer_reward']['frame'], 'beer_gold')
        self.assertEqual(dan_prof['beer_reward']['frame'], 'beer_silver')
        self.assertEqual(carl_prof['beer_reward']['frame'], 'beer_bronze')
        self.assertEqual(alice_prof['beer_reward']['frame'], '')

    async def test_cosmetics_trail_slot_sanitize_and_cloud_sync(self):
        # Locked/unknown trail is stripped; unlocked valid trail persists across cloud sync
        sanitized_bad = raid_api.sanitize_cosmetics({
            'unlocked': ['ribbon_frost'],
            'equipped': {'trail': 'trail_sparkler', 'ribbon': 'ribbon_frost'},
        })
        self.assertEqual(sanitized_bad['equipped']['trail'], '')
        self.assertEqual(sanitized_bad['equipped']['ribbon'], 'ribbon_frost')

        sanitized_ok = raid_api.sanitize_cosmetics({
            'unlocked': ['trail_sparkler', 'trail_neon_blade'],
            'equipped': {'trail': 'trail_sparkler'},
        })
        self.assertEqual(sanitized_ok['equipped']['trail'], 'trail_sparkler')

        u1 = build_init_data(72001, first_name='Spark', username='spark')
        r_post = await self.client.post(
            '/api/raid/profile/sync',
            headers={'X-Telegram-Init-Data': u1},
            json={
                'cosmetics': {
                    'unlocked': ['trail_sparkler', 'trail_neon_blade'],
                    'equipped': {'trail': 'trail_sparkler'},
                },
            },
        )
        self.assertEqual(r_post.status, 200)
        body = await r_post.json()
        self.assertEqual(body['profile']['cosmetics']['equipped']['trail'], 'trail_sparkler')
        self.assertIn('trail_sparkler', body['profile']['cosmetics']['unlocked'])

    async def test_cosmetics_per_surface_frames_survive_cloud_round_trip(self):
        # The client keeps frames per surface ({arena:{id,on}, hud:{id,on}}), so
        # the server used to drop the whole `frames` slot and mirror only the
        # legacy single `frame`: a second device could never learn the pick.
        sanitized = raid_api.sanitize_cosmetics({
            'unlocked': ['frame_frost', 'frame_bronze_pine'],
            'equipped': {'frames': {
                'arena': {'id': 'frame_frost', 'on': False},
                'hud': {'id': 'frame_bronze_pine', 'on': True},
            }},
        })
        self.assertEqual(
            sanitized['equipped']['frames'],
            {'arena': {'id': 'frame_frost', 'on': False}, 'hud': {'id': 'frame_bronze_pine', 'on': True}},
        )
        # The legacy slot keeps pointing at a real, worn frame.
        self.assertEqual(sanitized['equipped']['frame'], 'frame_frost')

        # A locked frame id is stripped, and the Garage is not a surface any more.
        stripped = raid_api.sanitize_cosmetics({
            'unlocked': ['frame_frost'],
            'equipped': {'frames': {'arena': {'id': 'frame_solstice_crown', 'on': True}, 'cards': {'id': 'frame_frost'}}},
        })
        self.assertEqual(stripped['equipped']['frames'], {'arena': {'id': '', 'on': True}, 'hud': {'id': '', 'on': True}})
        self.assertEqual(stripped['equipped']['frame'], '')
        self.assertNotIn('cards', stripped['equipped']['frames'])

        # An old save with a single `frame` still reaches the surfaces.
        legacy = raid_api.sanitize_cosmetics({'unlocked': ['frame_frost'], 'equipped': {'frame': 'frame_frost'}})
        self.assertEqual(
            legacy['equipped']['frames'],
            {'arena': {'id': 'frame_frost', 'on': True}, 'hud': {'id': 'frame_frost', 'on': True}},
        )

        u1 = build_init_data(73001, first_name='Рамка', username='frame')
        r_post = await self.client.post(
            '/api/raid/profile/sync',
            headers={'X-Telegram-Init-Data': u1},
            json={
                'cosmetics': {
                    'unlocked': ['frame_frost', 'frame_bronze_pine'],
                    'equipped': {'frames': {'arena': {'id': 'frame_frost', 'on': True}, 'hud': {'id': 'frame_bronze_pine', 'on': False}}},
                },
                'client_updated_at': 5000,
            },
        )
        self.assertEqual(r_post.status, 200)
        body = await r_post.json()
        self.assertEqual(body['profile']['cosmetics']['equipped']['frames']['arena']['id'], 'frame_frost')
        self.assertEqual(body['profile']['cosmetics']['equipped']['frames']['hud']['id'], 'frame_bronze_pine')
        self.assertFalse(body['profile']['cosmetics']['equipped']['frames']['hud']['on'])

        # Another device pushes nothing about frames: the server keeps the pick.
        r_get = await self.client.post(
            '/api/raid/profile/sync',
            headers={'X-Telegram-Init-Data': u1},
            json={'cosmetics': {'unlocked': ['frame_frost']}, 'client_updated_at': 5001},
        )
        self.assertEqual(r_get.status, 200)
        body2 = await r_get.json()
        self.assertEqual(body2['profile']['cosmetics']['equipped']['frames']['hud']['id'], 'frame_bronze_pine')
        self.assertIn('frame_bronze_pine', body2['profile']['cosmetics']['unlocked'])

    async def test_seasonal_event_and_fortunes_cloud_sync(self):
        # Monotonic merge preserves higher stage, unions ornaments/quests/fortunes across devices
        merged = raid_api.merge_seasonal(
            {
                'events': {
                    '2026_new_year': {
                        'stage': 'artifact_found',
                        'firstArtifact': 'fire_orb',
                        'startedAt': 2000,
                        'items': ['fire_orb'],
                        'stats': {'specialsKilled': 1, 'maxChain': 5, 'chains5Plus': 3, 'tilesCleared': 42, 'regionsVisited': ['fire']},
                        'claimedDays': [1],
                    }
                },
                'fortunes': {'unopened': 1, 'openedIds': [3], 'favorites': [3]},
            },
            {
                'events': {
                    '2026_new_year': {
                        'stage': 'active',
                        'firstArtifact': 'air_crystal',
                        'startedAt': 1000,
                        'items': ['air_crystal'],
                        'stats': {'specialsKilled': 4, 'maxChain': 9, 'chains5Plus': 7, 'tilesCleared': 115, 'regionsVisited': ['air']},
                        'claimedDays': [2],
                        'starLit': True,
                        'pilotHats': ['mage', 'ranger'],
                        'mechGarlands': ['warrior'],
                        'showFestiveGear': False,
                    }
                },
                'fortunes': {'unopened': 2, 'openedIds': [12], 'favorites': [3, 12]},
            },
        )
        ev = merged['events']['2026_new_year']
        self.assertEqual(ev['stage'], 'active')
        self.assertEqual(ev['firstArtifact'], 'fire_orb')
        self.assertEqual(ev['startedAt'], 1000)
        self.assertEqual(set(ev['items']), {'fire_orb', 'air_crystal'})
        self.assertEqual(ev['stats']['specialsKilled'], 4)
        self.assertEqual(ev['stats']['maxChain'], 9)
        self.assertEqual(ev['stats']['chains5Plus'], 7)
        self.assertEqual(ev['stats']['tilesCleared'], 115)
        self.assertEqual(ev['claimedDays'], [1, 2])
        self.assertTrue(ev['starLit'])
        self.assertEqual(set(merged['fortunes']['openedIds']), {3, 12})
        self.assertEqual(set(merged['fortunes']['favorites']), {3, 12})
        # Festive gear sets union across devices; incoming preference wins.
        self.assertEqual(set(ev['pilotHats']), {'mage', 'ranger'})
        self.assertEqual(set(ev['mechGarlands']), {'warrior'})
        self.assertFalse(ev['showFestiveGear'])

        # Cloud sync endpoint persists and returns sanitized seasonal data
        u1 = build_init_data(72002, first_name='Frost', username='frost')
        r_sync = await self.client.post(
            '/api/raid/profile/sync',
            headers={'X-Telegram-Init-Data': u1},
            json={
                'seasonal': {
                    'events': {
                        '2026_new_year': {
                            'stage': 'active',
                            'firstArtifact': 'fire_orb',
                            'items': ['fire_orb', 'water_pearl'],
                            'claimedDays': [1],
                        }
                    },
                    'fortunes': {'unopened': 1, 'openedIds': [5], 'favorites': [5]},
                }
            },
        )
        self.assertEqual(r_sync.status, 200)
        prof = (await r_sync.json())['profile']
        self.assertEqual(prof['seasonal']['events']['2026_new_year']['stage'], 'active')
        self.assertEqual(prof['seasonal']['events']['2026_new_year']['items'], ['fire_orb', 'water_pearl'])
        self.assertEqual(prof['seasonal']['fortunes']['favorites'], [5])

    async def test_leaderboard_periods_day_week_all_and_beer_active_slot(self):
        """Global leaderboard supports day/week/all periods and profile sync preserves 'beer' active slot."""
        from datetime import datetime, timedelta, timezone

        now_dt = datetime(2026, 11, 27, 15, 30, 0, tzinfo=timezone.utc)  # Friday
        now_ms = int(now_dt.timestamp() * 1000)
        today_ms = int((now_dt - timedelta(hours=2)).timestamp() * 1000)
        this_week_ms = int((now_dt - timedelta(days=2)).timestamp() * 1000)  # Wednesday (same ISO week)
        old_ms = int((now_dt - timedelta(days=25)).timestamp() * 1000)  # Last month

        await self.fake_db.raid_runs.insert_many([
            {
                'tg_id': 81001, 'display_name': 'Ветеран', 'username': 'vet', 'history_id': 'r-old',
                'category': 1, 'class_id': 'mage', 'difficulty': 1, 'score': 99000, 'turn': 420,
                'kills': 500, 'won': False, 'finished_at': old_ms, 'created_at': old_ms, 'seed': 101,
            },
            {
                'tg_id': 81002, 'display_name': 'Недельный', 'username': 'wk', 'history_id': 'r-week',
                'category': 1, 'class_id': 'warrior', 'difficulty': 1, 'score': 12500, 'turn': 120,
                'kills': 140, 'won': False, 'finished_at': this_week_ms, 'created_at': this_week_ms, 'seed': 202,
            },
            {
                'tg_id': 81003, 'display_name': 'Сегодняшний', 'username': 'day', 'history_id': 'r-day',
                'category': 1, 'class_id': 'rogue', 'difficulty': 1, 'score': 4200, 'turn': 55,
                'kills': 60, 'won': False, 'finished_at': today_ms, 'created_at': today_ms, 'seed': 303,
            },
        ])

        day_board = await raid_api.fetch_leaderboard_data(self.fake_db, 1, limit=10, tg_id=81003, period='day', now_ms=now_ms)
        self.assertEqual(day_board['period'], 'day')
        self.assertEqual(day_board['period_key'], '2026-11-27')
        self.assertEqual([e['tg_id'] for e in day_board['entries'] if e['tg_id'] > 0], [81003])
        self.assertEqual(day_board['me']['rank'], 1)

        week_board = await raid_api.fetch_leaderboard_data(self.fake_db, 1, limit=10, tg_id=81003, period='week', now_ms=now_ms)
        self.assertEqual(week_board['period'], 'week')
        self.assertEqual([e['tg_id'] for e in week_board['entries'] if e['tg_id'] > 0], [81002, 81003])
        self.assertEqual(week_board['me']['rank'], 2)

        all_board = await raid_api.fetch_leaderboard_data(self.fake_db, 1, limit=10, tg_id=81003, period='all', now_ms=now_ms)
        self.assertEqual(all_board['period'], 'all')
        self.assertEqual([e['tg_id'] for e in all_board['entries'] if e['tg_id'] > 0], [81001, 81002, 81003])
        self.assertEqual(all_board['me']['rank'], 3)

        # HTTP endpoint accepts period query and falls back invalid period to 'all'
        r_http = await self.client.get('/api/raid/leaderboard?category=1&period=bogus')
        self.assertEqual(r_http.status, 200)
        d_http = await r_http.json()
        self.assertEqual(d_http['period'], 'all')
        self.assertGreaterEqual(d_http['total_players'], 3)
        self.assertEqual([e['tg_id'] for e in d_http['entries'] if e['tg_id'] > 0], [81001, 81002, 81003])

        # Profile cloud sync preserves dedicated 'beer' active run slot independently of classic
        u_beer = build_init_data(81009, first_name='Пивовар', username='brewer')
        now_live = int(time.time() * 1000)
        r_sync = await self.client.post(
            '/api/raid/profile/sync',
            headers={'X-Telegram-Init-Data': u_beer},
            json={
                'active_runs': {
                    'classic': {'status': 'active', 'saved_at': now_live - 5000, 'history_id': 'c-1', 'turn': 12, 'raw': '{"t":12}'},
                    'beer': {'status': 'active', 'saved_at': now_live, 'history_id': 'b-1', 'turn': 27, 'raw': '{"t":27}'},
                }
            },
        )
        self.assertEqual(r_sync.status, 200)
        ar = (await r_sync.json())['profile']['active_runs']
        self.assertEqual(ar['classic']['turn'], 12)
        self.assertEqual(ar['beer']['turn'], 27)
        self.assertEqual(ar['beer']['history_id'], 'b-1')


if __name__ == '__main__':
    unittest.main()
