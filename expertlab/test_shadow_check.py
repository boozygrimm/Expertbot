from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
import shadow_check


class Preflight(unittest.TestCase):
    @patch('shadow_check.storage_id', create=True, return_value=-321)
    def test_no_credentials_or_redirects(self, storage):
        with tempfile.TemporaryDirectory() as folder, patch('urllib.request.build_opener') as build:
            key = Path(folder)/'video-prototype/.env'
            key.parent.mkdir()
            key.write_text('VIDEO_WORKER_KEY='+'x'*48)
            key.chmod(0o600)
            call = build.return_value.open
            call.side_effect = [TimeoutError(), HTTPError('url',401,'',{},None)]
            result = shadow_check.shadow_check(Path(folder)/'news')
            self.assertEqual(result, {'ready':'unreachable','paper-shadow':401})
            request = call.call_args.args[0]
            self.assertEqual(request.data,b'{"probe": -321}')
            self.assertNotIn('x'*48, request.get_header('Authorization'))
            self.assertFalse(call.call_args_list[0].args[0].has_header('Authorization'))
            self.assertIsNone(shadow_check.NoRedirect().redirect_request())
