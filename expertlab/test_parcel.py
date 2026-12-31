from pathlib import Path
import importlib.util
import shutil
import subprocess
import sys
import tempfile
import unittest


@unittest.skipUnless(importlib.util.find_spec('pyrage'), 'optional age transport')
class ParcelTests(unittest.TestCase):
    def test_independent_recovery(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            def run(*args, tool='parcel.py', ok=True, data=None):
                p = subprocess.run([sys.executable, Path(__file__).resolve().with_name(tool), *args],
                                   cwd=root, text=True, input=data, capture_output=True)
                self.assertEqual(p.returncode == 0, ok, p.stderr)
                if tool == 'parcel.py':
                    self.assertNotIn('PRIVATE_NOTE', p.stdout+p.stderr)
                    self.assertNotIn('AGE-SECRET', p.stdout+p.stderr)
                return p.stdout.strip()

            for name in ('sender','lab','recovery'):
                (root/name).mkdir()
            keys = [run('keygen','--key',name) for name in ('a','b','wrong')]
            run('keygen','--key','a',ok=False)
            self.assertEqual(run('public','--key','a'),keys[0])
            run('--root','sender','remember',tool='attic.py',data='{"source":"test","quote":"PRIVATE_NOTE"}')
            original = run('--root','sender','export',tool='attic.py')
            seal = ('seal','--root','sender','--to',keys[0],'--to',keys[1],'box.age')
            run(*seal)
            run(*seal,ok=False)
            shutil.rmtree(root/'sender')
            raw = (root/'box.age').read_bytes()
            self.assertNotIn(b'PRIVATE_NOTE',raw)
            (root/'bad.age').write_bytes(raw[:-1])
            run('receive','--root','lab','--key','wrong','box.age',ok=False)
            run('receive','--root','lab','--key','a','bad.age',ok=False)
            run('inspect','--root','lab','--key','a','box.age')
            self.assertFalse(run('--root','lab','export',tool='attic.py'))
            for target,key in (('lab','a'),('recovery','b')):
                run('receive','--root',target,'--key',key,'box.age')
                self.assertEqual(run('--root',target,'export',tool='attic.py'),original)
