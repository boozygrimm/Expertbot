import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from cloud_inventory import cloud_inventory


class CloudTest(unittest.TestCase):
    @patch('http.client.HTTPSConnection')
    def test_private_fixed_reads(self, client):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / 'lab'
            folder = root.parent / 'expertlab-cloud'
            folder.mkdir(mode=0o700)
            path = folder / '.env'
            path.write_text('CLOUDFLARE_ACCOUNT_ID=' + 'a'*32 + '\nCLOUDFLARE_EMAIL=x@y\nCLOUDFLARE_GLOBAL_API_KEY=private')
            path.chmod(0o644)
            self.assertEqual(cloud_inventory(root), {'configuration': 'permissions'})
            client.assert_not_called()
            path.chmod(0o600)
            response = client.return_value.getresponse.return_value
            response.status = 302
            response.read.return_value = b'{"errors":[{"code":12,"message":"private"}]}'
            self.assertEqual(cloud_inventory(root), {'account': {'http': 302, 'ok': False, 'code': 12}})
            response.status = 200
            response.read.return_value = b'{"success":true,"result":{"id":"' + b'a'*32 + b'"}}'
            report = cloud_inventory(root)
            self.assertTrue(report['ai']['ok'])
            self.assertNotIn('private', str(report))
            for call in client.return_value.request.call_args_list:
                self.assertEqual(call.args[0], 'GET')
            response.read.return_value = b'{"success":true,"result":[{}]}'
            # An unverified account never reaches model invocation.
            self.assertNotIn('flux', cloud_inventory(root, True))
            response.read.return_value = b'{"errors":[{"code":123}]}'
            response.status = 403
            from cloud_inventory import cloud_probe
            self.assertEqual(cloud_probe(folder, 'a'*32, {})['code'], 123)
            self.assertEqual(cloud_probe(folder, 'a'*32, {}), {'reserved': False, 'reason': 'duplicate'})

    def test_permission_scope_and_ambiguity(self):
        from cloud_inventory import art_permissions
        group = dict(name='Workers AI Write', scopes=['com.cloudflare.api.account'])
        self.assertEqual(art_permissions([group, group, dict(group, scopes=['other']),
                                          dict(group, name='Workers Scripts Write')]),
                         {'Write': 2, 'Edit': 0, 'Read': 0})

    @patch('http.client.HTTPSConnection')
    def test_artist_once(self, client):
        from cloud_inventory import issue_artist
        import json
        groups = [dict(id='b'*32, name='Workers AI Write', scopes=['com.cloudflare.api.account'])]
        report = dict(account=dict(ok=True), ai=dict(ok=True), permissions=dict(ok=True),
                      tokens=dict(ok=True, named=0, complete=True), subscriptions=dict(empty=True))
        response = client.return_value.getresponse.return_value
        response.status = 200
        response.read.return_value = json.dumps(dict(success=True, result=dict(id='c'*32, value='secret'*6)))
        with tempfile.TemporaryDirectory() as tmp:
            def issue():
                return issue_artist(Path(tmp), 'a'*32, {}, report, groups)
            report['tokens']['named'] = 1
            self.assertEqual(issue(), {'state': 'blocked'})
            report['tokens']['named'] = 0
            result = issue()
            self.assertTrue(result['verified'])
            self.assertNotIn('secret', str(result))
            self.assertEqual((Path(tmp)/'artist.json').stat().st_mode & 0o777, 0o600)
            issue()
            self.assertEqual(client.return_value.request.call_count, 2)
            from cloud_inventory import check_artist
            response.read.return_value = json.dumps(dict(result=dict(id='c'*32, status='disabled')))
            self.assertFalse(check_artist(Path(tmp), 'a'*32)['active'])
            self.assertEqual(client.return_value.request.call_count, 4)

    def test_shared_limit(self):
        from cloud_inventory import reserve_flux
        from concurrent.futures import ThreadPoolExecutor
        with tempfile.TemporaryDirectory() as tmp, ThreadPoolExecutor(6) as pool:
            folder = Path(tmp)
            (folder/'flux-test-2027-01-01').touch()
            def reserve(i):
                return reserve_flux(folder, str(i), '2027-01-01')
            self.assertIsNone(reserve(0))
            self.assertEqual(list(pool.map(reserve, range(1, 17))).count(None), 8)
            self.assertEqual(reserve(17), 'daily_limit')
            self.assertEqual(reserve_flux(folder, '0', '2027-01-02'), 'duplicate')
            self.assertIsNone(reserve_flux(folder, '17', '2027-01-02'))
