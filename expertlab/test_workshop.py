import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


class WorkshopTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)/'lab'
        self.file = Path(tmp.name)/'test.png'
        self.file.write_bytes(b'\x89PNG\r\n\x1a\n')
        self.args = ['record', '--project', 'pilot', '--question', 'Что узнали?', '--sha', 'a'*40,
                     '--finding', 'Наблюдение', '--next-step', 'Повторить', '--file', self.file]

    def cli(self, *args, ok=True):
        result = subprocess.run([sys.executable, Path(__file__).with_name('workshop.py'),
                                 '--root', self.root, *args], capture_output=True, text=True)
        self.assertEqual(result.returncode == 0, ok, result.stderr)
        return result.stdout.strip()

    def test_restart_and_integrity(self):
        key = self.cli(*self.args, '--outcome', 'failed')
        self.cli('init')
        self.cli(*self.args, '--outcome', 'passed')
        self.file.unlink()
        rows = self.cli('verify', '--sha', 'a'*40).splitlines()
        self.assertEqual([json.loads(row)['outcome'] for row in rows], ['failed', 'passed'])
        self.cli('verify', '--sha', 'b'*40, ok=False)
        (self.root/'artifacts'/key/self.file.name).write_bytes(b'12345678')
        self.cli('verify', ok=False)
        self.assertEqual(len(self.cli('list').splitlines()), 2)

    def test_incomplete(self):
        self.cli(*self.args, '--outcome', 'passed', '--file', self.file, ok=False)
        self.assertFalse(list((self.root/'research').iterdir()))
        self.assertFalse(list((self.root/'artifacts').iterdir()))

    def test_existing_project(self):
        self.cli('init')
        note = self.root/'projects'/'notes'
        note.write_text('keep')
        self.cli('init')
        self.assertEqual(note.read_text(), 'keep')
        (self.root/'research').rmdir()
        (self.root/'research').symlink_to(self.root/'projects')
        self.cli('init', ok=False)
