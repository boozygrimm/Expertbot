import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


@unittest.skipUnless(importlib.util.find_spec('pyrage'), 'optional age transport')
class MailTest(unittest.TestCase):
    def test_restart(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        def cli(*args, tool='mailbox_lab', data='', ok=True):
            p = subprocess.run([sys.executable, Path(__file__).resolve().with_name(tool+'.py'), *args],
                               input=data, text=True, capture_output=True, cwd=root)
            self.assertEqual(p.returncode == 0, ok, p.stderr)
            self.assertNotIn('четверг', p.stderr)
            return p.stdout

        a,b,c = [root/name for name in ('arena','lab','other')]
        for home in (a,b,c):
            home.mkdir(mode=0o700)
            subprocess.run(['ssh-keygen','-q','-t','ed25519','-N','','-f',home/'sign'],check=True)
        for home,peer in ((a,b),(b,a),(c,b)):
            (home/'allowed').write_text('peer '+(peer/'sign.pub').read_text())
            pub = cli('keygen','--key',home/'identity',tool='parcel')
            if home != c:
                (peer/'peer.agepub').write_text(pub)
        (c/'peer.agepub').write_bytes((a/'peer.agepub').read_bytes())
        cli('--root',root,'remember',tool='attic',data='{"source":"test","episode":"четверг"}')
        for sender,name in ((a,'one'),(a,'two'),(c,'fake')):
            cli('--home',sender,'ask',name,data='четверг')
        lab = ('--home',b,'--root',root,'answer')
        cli(*lab,'fake','no',ok=False)
        cli(*lab,'one','reply')
        cli('--root',root,'remember',tool='attic',data='{"source":"new","episode":"четверг"}')
        cli(*lab,'one','retry')
        self.assertEqual((root/'reply').read_bytes(),(root/'retry').read_bytes())
        for name in ('one','reply','lab/receipts.sqlite'):
            self.assertNotIn('четверг'.encode(),(root/name).read_bytes())
        read = ('--home',a,'read')
        cli(*read,'two','reply',ok=False)
        self.assertEqual(len(json.loads(cli(*read,'one','reply'))),1)
        cli(*lab,'two','fresh')
        self.assertEqual(len(json.loads(cli(*read,'two','fresh'))),2)
