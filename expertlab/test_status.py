"""Exercise the exact inline workflow offline; the live job never checks out PR code."""
import json
from pathlib import Path
import textwrap
import unittest
from unittest.mock import patch


class StatusTest(unittest.TestCase):
    def test_status(self):
        path = Path(__file__).resolve().parents[1]/'.github/workflows/expertlab-status.yml'
        code = textwrap.dedent(path.read_text().split("<<'PY'\n")[1].split('\n          PY')[0])
        for status, name, state in [(200, 'expertlab', 'suspended'), (200, 'other', 'running'),
                                    (200, 'expertlab', 'bad\nnotice'), (403, '', ''), (302, '', '')]:
            with self.subTest(status=status, name=name), patch.dict('os.environ', LAB_ID='m_test', LAB_KEY='fake'), \
                 patch('http.client.HTTPSConnection') as client, patch('builtins.print') as output:
                response = client.return_value.getresponse.return_value
                response.status = status
                response.read.return_value = json.dumps(dict(id='m_test', name=name, state=state))
                if state == 'suspended':
                    exec(code, {})
                    output.assert_called_once_with('::notice title=ExpertLab::expertlab-status-v1 suspended')
                else:
                    with self.assertRaises(SystemExit):
                        exec(code, {})
                    output.assert_not_called()
                client.return_value.request.assert_called_once_with('GET', '/v1/machines/m_test', headers={'X-API-Key': 'fake'})
