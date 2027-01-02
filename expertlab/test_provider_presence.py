from pathlib import Path
import tempfile
import unittest
from provider_presence import provider_flags, PROVIDER_FIELDS


class PresenceTest(unittest.TestCase):
    def test_private_only(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d).resolve()/'.env'
            path.write_text('GROQ_KEYS=fake\nUNKNOWN=fake\nGEMINI_KEYS= ,\n')
            path.chmod(0o600)
            flags = provider_flags(path)
            self.assertEqual(flags, {k:k=='GROQ_KEYS' for k in PROVIDER_FIELDS})
            link = path.parent/'link'
            link.symlink_to(path)
            self.assertIsNone(provider_flags(link))
            path.chmod(0o644)
            self.assertIsNone(provider_flags(path))
