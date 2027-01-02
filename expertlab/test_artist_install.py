import hashlib
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import artist_install as install
import letter


class Switch(unittest.TestCase):
    def test_switch_and_restore(self):
        with tempfile.TemporaryDirectory() as name:
            root = Path(name).resolve()
            old = root/install.OLD_RELEASE/'news_prototype'
            old.mkdir(parents=True)
            (old/'trial.sh').touch()
            (old/'editorial_art.py').touch()
            (root/'news').symlink_to(old/'trial.sh')
            (root/'bootstrap.lock').touch()
            (root/'state').mkdir()
            (root/'state/hourly.json').write_text('{"slots":[]}')
            (root/'.env').write_text('CLOUDFLARE_ACCOUNT_ID='+'a'*32)
            with patch.object(install, 'identity', letter.identity, create=True), patch.object(install, 'decrypt', letter.decrypt, create=True):
                cert = install.install_art(root, 'address', '', '')
                packet = letter.encrypt(cert, dict(account='b'*32, token='c'*40))
                (root/'venv/bin').mkdir(parents=True)
                (root/'venv/bin/python').symlink_to('/usr/bin/true')  # isolate the studio import check
                with patch.object(install, 'OLD_ART', hashlib.sha256(b'').hexdigest()):
                    self.assertEqual(install.install_art(root, 'activate', 'new', packet), 'active')
                self.assertEqual(install.install_art(root, 'limit:0', 'new', ''), 'updated')
                self.assertEqual((root/'artist-private/limit').read_text(), '0')
                self.assertEqual(install.install_art(root, 'rollback', 'new', ''), 'rolled_back')
                self.assertEqual((root/'news').resolve(), old/'trial.sh')
                self.assertNotIn('c'*40, (root/'.env').read_text())

    def test_studio_probe_is_pinned(self):
        self.assertLess(int(hashlib.sha256(b'studio-check-2').hexdigest()[:8], 16) % 10, 3)
        compile(install.STUDIO_TEST, 'artist-check', 'exec')
        with tempfile.TemporaryDirectory() as name:
            self.assertEqual(install.install_art(Path(name).resolve(), 'test', '', ''), 'release')
