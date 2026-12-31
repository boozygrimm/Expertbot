import base64
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

import attic
import letter
import verify_vm


class Exchange(unittest.TestCase):
    def test_isolated_processes(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            db = attic.connect(root)
            with db:
                attic.put(db,dict(source='workshop:20261231T065931000000Z-52919852950',episode='private_52919852950'))
                attic.put(db,dict(source='private',episode='52919852950'))
            db.close()

            def execute(ident,key,code):
                self.assertNotIn('private_52919852950',code)
                code = code.replace('/data/expertlab',str(root))
                return 'running',subprocess.check_output([sys.executable,'-I','-S','-c',code],text=True)

            def send(encoded):
                with patch.object(verify_vm,'execute',execute), patch('builtins.print') as log, patch.dict(os.environ,
                        LAB_ID='fixture',LAB_KEY='fixture',GITHUB_SHA='a'*40,GITHUB_RUN_ID='1',GITHUB_RUN_ATTEMPT='1'):
                    letter.relay(encoded)
                    return log.call_args.args[-1]

            cert = base64.b64decode(send('')).decode()
            self.assertEqual(cert,base64.b64decode(send('')).decode())
            for name in ('one','two'):
                home = root/name
                home.mkdir(mode=0o700)
                request = letter.ask(home,cert,'52919852950')
                answer = send(request)
                rows = letter.receive(home,request,answer)
                self.assertEqual(len(rows),1)
                self.assertEqual(rows[0]['episode'],'private_52919852950')
                self.assertNotIn('related',rows[0])
                with self.assertRaises(ValueError):
                    letter.receive(home,request+'x',answer)
            with self.assertRaises(subprocess.CalledProcessError):
                letter.receive(root/'one',request,answer)
