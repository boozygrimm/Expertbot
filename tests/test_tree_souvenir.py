"""Focused tests for the standalone New Year archive's stored choice."""
import os
import unittest

if not os.environ.get('MONGO_URI'):
    os.environ['MONGO_URI'] = 'mongodb://localhost:27017'

from aiohttp import web
from aiohttp.test_utils import AioHTTPTestCase

import raid_api
from tests.test_raid_api import TEST_BOT_TOKEN, build_init_data, make_fake_db


class TreeSouvenirValidationTests(unittest.TestCase):
    def test_invalid_and_competing_choices(self):
        first = {'id': 'trail_stardust', 'chosenAt': 100}
        later = {'id': 'trail_frost_mist', 'chosenAt': 200}
        self.assertEqual(raid_api.merge_tree_souvenirs(first, later), first)
        self.assertEqual(raid_api.merge_tree_souvenirs(later, first), first)
        tie = {'id': 'trail_frost_mist', 'chosenAt': 100}
        self.assertEqual(raid_api.merge_tree_souvenirs(first, tie), tie)
        for bad in ({'id': [], 'chosenAt': 1}, {'id': 'other', 'chosenAt': 1},
                    {'id': 'trail_stardust', 'chosenAt': True}, {'id': 'trail_stardust', 'chosenAt': '100'}):
            self.assertIsNone(raid_api.sanitize_tree_souvenir(bad))
            self.assertEqual(raid_api.merge_tree_souvenirs(first, bad), first)


class TreeSouvenirCloudTests(AioHTTPTestCase):
    async def get_application(self):
        self.fake_db = make_fake_db()
        app = web.Application()
        raid_api.register_raid_routes(app, db_inst=self.fake_db, bot_token=TEST_BOT_TOKEN)
        return app

    async def test_guest_union_and_old_client_cannot_erase_choice(self):
        registration = await (await self.client.post('/api/raid/guest/register', json={})).json()
        token = registration['token']
        guest = {'Authorization': f'Bearer {token}'}
        account = {'X-Telegram-Init-Data': build_init_data(74901)}
        first = {'id': 'trail_stardust', 'chosenAt': 100}
        later = {'id': 'trail_frost_mist', 'chosenAt': 200}
        def progress(item, souvenir=None):
            ev = {'stage': 'active', 'items': [item]}
            if souvenir is not None:
                ev['treeSouvenir'] = souvenir
            return {'events': {'2026_new_year': ev}}

        self.assertEqual((await self.client.post('/api/raid/profile/sync', headers=guest, json={
            'seasonal': progress('fire_orb', first), 'cosmetics': {'unlocked': [first['id']]},
        })).status, 200)
        self.assertEqual((await self.client.post('/api/raid/profile/sync', headers=account, json={
            'seasonal': progress('water_pearl', later), 'cosmetics': {'unlocked': [later['id']]},
        })).status, 200)
        linked = await self.client.post('/api/raid/guest/merge', headers=account, json={'guest_token': token})
        self.assertEqual(linked.status, 200)
        response = await self.client.post('/api/raid/profile/sync', headers=account, json={
            'seasonal': progress('earth_owl'),  # old client has no choice field
        })
        self.assertEqual(response.status, 200)
        profile = (await response.json())['profile']
        ev = profile['seasonal']['events']['2026_new_year']
        self.assertEqual(ev['treeSouvenir'], first)
        self.assertEqual(set(ev['items']), {'fire_orb', 'water_pearl', 'earth_owl'})
        self.assertTrue({first['id'], later['id']} <= set(profile['cosmetics']['unlocked']))
