from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
import shadow_check


class Preflight(unittest.TestCase):
    def test_no_credentials_or_redirects(self):
        with tempfile.TemporaryDirectory() as folder, patch('urllib.request.build_opener') as build:
            key = Path(folder)/'paper-shadow.key'
            key.write_text('x'*48)
            key.chmod(0o600)
            call = build.return_value.open
            call.side_effect = [TimeoutError(), HTTPError('url',401,'',{},None)]
            result = shadow_check.shadow_check(Path(folder))
            self.assertEqual(result, {'ready':'unreachable','paper-shadow':401,'studio_key':True})
            request = call.call_args.args[0]
            self.assertEqual(request.data,b'{}')
            self.assertFalse(request.has_header('Authorization'))
            self.assertIsNone(shadow_check.NoRedirect().redirect_request())
