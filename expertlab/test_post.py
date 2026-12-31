import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import post


class PostTests(unittest.TestCase):
    def test_resume_never_dispatches(self):
        sha = 'a'*40
        with tempfile.TemporaryDirectory() as tmp, patch.object(post.report,'get',return_value={'sha':sha}), \
                patch.object(post.letter,'identity',return_value='key'), \
                patch.object(post.letter,'encrypt',return_value='packet'), \
                patch.object(post,'dispatch',return_value=17) as dispatch, \
                patch.object(post.subprocess,'run',side_effect=[subprocess.TimeoutExpired('watch',300),None]), \
                patch.object(post.letter,'fetch',return_value='answer') as fetch, \
                patch.object(post.letter,'receive',return_value=[{'id':'received'}]) as receive:
            home = Path(tmp)
            with self.assertRaises(subprocess.TimeoutExpired):
                post.send(home,'remember',{'source':'test','episode':'fixture'})
            self.assertEqual(post.collect(home),[{'id':'received'}])
            dispatch.assert_called_once_with('packet')
            fetch.assert_called_once_with(17,sha,'reply')
            receive.assert_called_once_with(home,'packet','answer')

    def test_explicit_run_id_only(self):
        with patch.object(post.subprocess,'check_output',side_effect=[b'{"workflow_run_id":42}',b'{}']) as call:
            self.assertEqual(post.dispatch('encrypted'),42)
            self.assertTrue(json.loads(call.call_args.kwargs['input'])['return_run_details'])
            self.assertNotIn('encrypted',call.call_args.args[0])
            with self.assertRaises(KeyError):
                post.dispatch('encrypted')
