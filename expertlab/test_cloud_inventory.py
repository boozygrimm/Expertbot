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
            self.assertEqual(cloud_probe(folder, 'a'*32, {}), {'reserved': False})

    def test_permission_scope_and_ambiguity(self):
        from cloud_inventory import art_permissions
        group = dict(name='Workers AI Write', scopes=['com.cloudflare.api.account'])
        self.assertEqual(art_permissions([group, group, dict(group, scopes=['other']),
                                          dict(group, name='Workers Scripts Write')]),
                         {'Write': 2, 'Edit': 0, 'Read': 0})
