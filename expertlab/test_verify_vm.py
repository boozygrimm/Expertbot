import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

import base64
import beacon
import report
import verify_vm as vm


class Notebook(unittest.TestCase):
    ident = 'm_' + 'a'*26
    machine = dict(id=ident, name='expertlab', guestUser='user', state='suspended')
    ok = dict(exitCode=0, stdout='verified-v1\n'+base64.b64encode(beacon.card()).decode()+'\n', stderr='')

    def test_real_artifact(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            key = '20261231T023724905677Z-e746b5ef589942b8baaecbdccac8fe0f'
            (root/'research').mkdir()
            artifact = root/'artifacts'/key/'workshop.py'
            artifact.parent.mkdir(parents=True)
            artifact.write_bytes(Path(__file__).with_name('workshop.py').read_bytes())
            entry = dict(project='ExpertLab', id=key, sha='2e06939a644fe8f05e844b2ce7d2fe33de042e98',
                         files=[dict(name='workshop.py',size=5028,sha256='9df35219aad0fd5ac7f8f50e3c1f25714257ed45b2419e6e3b7d8f27bfb3d108')])
            (root/'research'/(key+'.json')).write_text(json.dumps(entry))
            code = vm.CHECK.replace('/data/expertlab', tmp)
            def check():
                return subprocess.run([sys.executable, '-I', '-S', '-c', code], capture_output=True)
            self.assertEqual(check().stdout,b'verified-v1\n')
            artifact.write_bytes(b'z'*5028)
            self.assertEqual(check().returncode, 5)

    def test_fixed_request(self):
        with patch.object(vm, 'request', side_effect=[self.machine, self.ok, dict(self.machine,state='running')]) as call:
            self.assertEqual(vm.verify(self.ident, 'fixture'), ('suspended','running',beacon.card()))
            self.assertEqual(call.call_args_list[1].args[3]['argv'][:5], ['/usr/bin/sudo','-n','-u','expertlab','--'])
        for changes in [dict(name='other'), dict(id='other'), dict(guestUser='root'), dict(state='stopped')]:
            with patch.object(vm, 'request', return_value=dict(self.machine, **changes)) as call:
                with self.assertRaises(SystemExit):
                    vm.verify(self.ident,'fixture')
                self.assertEqual(call.call_count, 1)

    def test_no_false_success(self):
        for changes in [dict(exitCode=5), dict(stdout='secret'), dict(truncated=True), dict(timedOut=True)]:
            with patch.object(vm,'request',side_effect=[self.machine,dict(self.ok,**changes)]):
                with self.assertRaises(SystemExit):
                    vm.verify(self.ident,'fixture')

    def test_receipt(self):
        run = dict(path='.github/workflows/expertlab-verify.yml', head_branch='main', event='workflow_dispatch',
                   head_sha='abc', run_attempt=1, conclusion='success')
        job = dict(name='ExpertLab / verify',conclusion='success',check_run_url='/checks/3')
        for kind in ('hosted','notebook'):
            notices = [dict(annotation_level='notice',message=f'expertlab-v1 {kind} abc 11 1')]
            with patch.object(report,'get',side_effect=[run,{'jobs':[job]},notices]), patch('builtins.print'):
                if kind == 'hosted':
                    with self.assertRaises(ValueError):
                        report.report(11,'abc')
                else:
                    self.assertEqual(report.report(11,'abc'),0)

    def test_card(self):
        encoded = subprocess.check_output([sys.executable,'-I','-S','-c',vm.CARD]).strip()
        self.assertEqual(vm.decode(encoded),beacon.card())
        with self.assertRaises(ValueError):
            vm.decode(base64.b64encode(b'x'*246))
        with patch.object(vm,'request',side_effect=[self.machine,self.ok,self.machine]):
            with self.assertRaises(SystemExit):
                vm.verify(self.ident,'fixture')
