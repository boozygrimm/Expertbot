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

    def test_storage(self):
        news = self.root/'expertbot-news-trial'
        cache = news/'cache'
        cache.mkdir(parents=True)
        (cache/'hidden.db').write_bytes(b'abc')
        (cache/'alias.db').hardlink_to(cache/'hidden.db')
        (cache/'photo.png').write_bytes(b'1234')
        (news/'outside').symlink_to('/')
        (news/'backup.zip').write_bytes(b'12345')
        def scan(code):
            raw = subprocess.check_output([sys.executable,'-I','-S','-c',code.replace('/data',str(self.root))])
            self.assertNotIn(b'hidden',raw)
            return studio.storage_report(json.loads(raw))
        result = scan(studio.STORAGE)
        rows = result['totals']['news']
        self.assertEqual(rows['database'][:2],[1,3])
        self.assertEqual(rows['cache'][:2],[1,4])
        self.assertEqual(rows['archive'][:2],[1,5])
        self.assertEqual(result['stats']['links'],1)
        self.assertEqual(result['stats']['duplicates'],1)
        self.assertEqual(scan(studio.STORAGE.replace('remaining = 300000','remaining = 1'))['stats']['limited'],1)
        rows['other'][0]='secret'
        with self.assertRaises(ValueError):
            studio.storage_report(result)

    def test_voice_and_cross_group_links(self):
        voice = self.root/'teratts-test/hf/blobs'
        voice.mkdir(parents=True)
        (voice/'opaque').write_bytes(b'weight')
        (voice/'pointer').symlink_to('opaque')
        video = self.root/'video-prototype'
        video.mkdir()
        (video/'shared').hardlink_to(voice/'opaque')
        (voice/'model.onnx').write_bytes(b'test')
        raw = subprocess.check_output([sys.executable,'-I','-S','-c',studio.STORAGE.replace('/data',str(self.root))])
        result = studio.storage_report(json.loads(raw))
        self.assertNotIn(b'opaque',raw)
        self.assertEqual(result['stats']['shared'],1)
        self.assertEqual(result['stats']['voice_links'],1)
        self.assertGreaterEqual(result['totals']['voice']['weights'][1],4)

    def test_active_swap_not_guessed_by_filename(self):
        (self.root/'swapfile').touch()
        (self.root/'large-file').touch()
        active = self.root/'active'
        active.write_text('header\n'+str(self.root/'large-file')+' file 1 2 3\n')
        code = studio.STORAGE.replace('/data',str(self.root)).replace('/proc/swaps',str(active))
        raw = subprocess.check_output([sys.executable,'-I','-S','-c',code])
        rows = studio.storage_report(json.loads(raw))['totals']['other']
        self.assertEqual(rows['swap'][0],1)
        self.assertEqual(rows['swap_name'][0],1)
