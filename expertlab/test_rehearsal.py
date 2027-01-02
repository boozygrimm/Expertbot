import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import attic
import cards
import rehearsal


class Drill(unittest.TestCase):
    def test_isolated(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            db = attic.connect(root)
            with db:
                attic.remember(db,dict(source='test',episode='private note'))
            db.close()
            cards.registry(root/'.attic/cards.sqlite',dict(op='restore',snapshot=cards.card_snapshot([])))
            code = rehearsal.program().replace('/data/expertlab',tmp)
            out = subprocess.check_output([sys.executable,'-I','-S','-c',code])
            self.assertEqual(json.loads(out)['memories'],1)
            self.assertNotIn(b'private note',out)
            self.assertEqual(list(root.iterdir()),[root/'.attic'])
