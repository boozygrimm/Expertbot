import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from paper_control import mirror_source


class Mirror(unittest.TestCase):
    def test_isolated_dispatch(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root/'venv/bin').mkdir(parents=True)
            (root/'venv/bin/python').symlink_to(sys.executable)
            (root/'news').symlink_to(root/'release/news_prototype/trial.sh')
            source = mirror_source(Path(__file__).parent).replace('/data/expertbot-news-trial',folder)
            source = source.replace('    run(check, storage_id, stage, studio_key, URL)',
                                    '''    print("confirmed"); print("ignored"); print(json.dumps(dict(message=1,due=2,version=1)))''')
            output = subprocess.check_output([sys.executable,'-I','-S','-c',source])
            self.assertEqual(json.loads(output),dict(exit=0,rows=['confirmed',dict(message=1,due=2,version=1)]))
