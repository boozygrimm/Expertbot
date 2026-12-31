import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

import studio
import setup_studio


class Studio(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.ident = 'm_'+'a'*26
        self.path = self.root/'.studio.env'
        self.path.write_text(f'STUDIO_ID={self.ident}\nSTUDIO_NAME=demo\nSTUDIO_KEY=test_key\n')
        self.path.chmod(0o600)
        self.machine = dict(id=self.ident,name='demo',state='suspended',guestUser='user')

    def test_inventory(self):
        code = studio.INVENTORY.replace('/data',str(self.root))
        (self.root/'expertbot-news-trial').mkdir()
        raw = subprocess.check_output([sys.executable,'-I','-S','-c',code])
        with patch('http.client.HTTPSConnection') as http:
            conn = http.return_value
            resp = conn.getresponse.return_value
            resp.status = 200
            resp.read.side_effect = [json.dumps(self.machine),json.dumps(dict(exitCode=0,stdout=raw.decode()))]
            result = studio.studio_inventory(self.root)
            self.assertEqual(result['news'],'directory')
            self.assertEqual(result['video'],'missing')
            self.assertNotIn('test_key',str(result))
            first,second = conn.request.call_args_list
            self.assertEqual(first.args[0],'GET')
            self.assertEqual(second.args,('POST','/v1/machines/'+self.ident+'/exec'))
            self.assertEqual(json.loads(second.kwargs['body']),dict(argv=['/usr/bin/python3','-I','-S','-c',studio.INVENTORY]))

    def test_stop_before_exec(self):
        for changes in [dict(name='other'),dict(id='other'),dict(state='stopped'),dict(guestUser='root')]:
            with patch.object(studio,'studio_request',return_value=dict(self.machine,**changes)) as api:
                self.assertIn('error',studio.studio_inventory(self.root))
                self.assertEqual(api.call_count,1)
        self.path.chmod(0o644)
        with patch.object(studio,'studio_request') as api:
            self.assertEqual(studio.studio_inventory(self.root),{'error':'invalid_config'})
            api.assert_not_called()

    def test_no_raw_errors(self):
        for result in [dict(exitCode=0,stdout='test_key'),dict(exitCode=0,truncated=True),dict(error='http',status=403)]:
            with patch.object(studio,'studio_request',side_effect=[self.machine,result]):
                reply = studio.studio_inventory(self.root)
                self.assertIn('error',reply)
                self.assertNotIn('test_key',str(reply))

    def test_setup(self):
        self.path.unlink()
        with patch('builtins.input',side_effect=[self.ident,'demo']*2), patch('getpass.getpass',side_effect=['fixture','new']):
            setup_studio.setup(self.root)
            with self.assertRaises(FileExistsError):
                setup_studio.setup(self.root)
        self.assertEqual(studio.studio_config(self.root),(self.ident,'demo','fixture'))
