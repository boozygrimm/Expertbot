import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import install_attic


class Install(unittest.TestCase):
    def test_existing_workshop(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            tools = root/'tools'
            tools.mkdir()
            original = tools/'workshop.py'
            original.write_text('old')
            key = '20261231T023724905677Z-e746b5ef589942b8baaecbdccac8fe0f'
            (root/'research').mkdir()
            archive = root/'artifacts'/key
            archive.mkdir(parents=True)
            data = Path(__file__).with_name('workshop.py').read_bytes()
            (archive/'workshop.py').write_bytes(data)
            record = dict(id=key, project='ExpertLab', recorded='2026-12-31T02:37:24+00:00',
                          sha='2e06939a644fe8f05e844b2ce7d2fe33de042e98', question='fixture',
                          outcome='inconclusive', finding='old', next_step='verify',
                          files=[dict(name='workshop.py',size=len(data),
                                      sha256=hashlib.sha256(data).hexdigest())])
            manifest = root/'research'/(key+'.json')
            manifest.write_text(json.dumps(record))
            code = install_attic.bundle('a'*40).replace('/data/expertlab',str(root))
            code = code.replace('os.getuid() == 0 or ', '')
            def run():
                return subprocess.run([sys.executable,'-I','-S','-c',code],capture_output=True)
            first = run()
            self.assertEqual(first.stdout,b'verified-v1\nattic-ready-v1\n',first.stderr)
            self.assertEqual(run().returncode,0)
            self.assertEqual(original.read_text(),'old')
            self.assertEqual(json.loads(manifest.read_text()),record)
            entry, = (root/'research').glob('*52919852950.json')
            self.assertEqual(json.loads(entry.read_text())['outcome'],'passed')
            image, = (root/'artifacts').glob('*/*.png')
            image.write_bytes(b'x'*246)
            self.assertEqual(run().returncode,7)
            self.assertEqual(image.read_bytes(),b'x'*246)
