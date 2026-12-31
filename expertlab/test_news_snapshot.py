import json
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import unittest

import letter
import news_snapshot
import news_vault


class Backup(unittest.TestCase):
    def test_guest_to_lab(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            studio = root/'news'
            studio.mkdir(mode=0o700)
            (studio/'state').mkdir()
            (studio/'bootstrap.lock').touch()
            (studio/'.env').write_text('GEMINI_KEYS=private-test\nTELEGRAM_TOKEN=test')
            (root/'.attic').mkdir(mode=0o700)
            for name in ('editorial','channel-delivery'):
                with sqlite3.connect(studio/'state'/f'{name}.db') as db:
                    db.execute('CREATE TABLE posts(status TEXT)')
                    db.execute("INSERT INTO posts VALUES ('sent')")
            def api(ident,key,program=None):
                if not program:
                    return dict(id=ident,name='studio',guestUser='user')
                raw = subprocess.check_output([sys.executable,'-I','-S','-c',program],text=True)
                self.assertNotIn('private-test',raw)
                return dict(exitCode=0,stdout=raw)
            scope = dict(vars(letter),studio_config=lambda r:('id','studio','key'),studio_request=api)
            exec(Path(news_vault.__file__).read_text(),scope)
            source = Path(news_snapshot.__file__).read_text().replace(str(news_snapshot.ROOT),str(studio))
            result = scope['vault'](root,'test',source)
            self.assertTrue(result['verified'])
            self.assertEqual(result['sent'],1)
            self.assertNotIn('private-test',json.dumps(result))
            self.assertEqual(scope['vault'](root,'test',source),result)
            path = root/'backups/news-test.cms'
            self.assertNotIn(b'private-test',path.read_bytes())
            path.write_bytes(b'X'+path.read_bytes()[1:])
            with self.assertRaises(ValueError):
                scope['vault'](root,'test',source)
