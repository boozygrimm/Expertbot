import io
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch

import paper_job
import paper_lab


class Paper(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()

    def test_isolated_launch(self):
        with patch.object(paper_lab,'BASE',self.root), patch('subprocess.run') as run:
            run.return_value.returncode = 0
            def start(mode):
                return paper_lab.launch(mode,'a'*40,'b'*64,'12','script')['stage']
            self.assertEqual(start('multi'),'needs_env')
            run.assert_not_called()
            env = self.root/'.env'
            env.write_text('test-secret')
            env.chmod(0o600)
            self.assertEqual(start('prepare'),'started')
            self.assertNotIn('.env',str(run.call_args))
            self.assertEqual(start('multi'),'started')
            args = run.call_args.args[0]
            self.assertIn('--cap-drop=ALL',args)
            self.assertIn(f'type=bind,src={env},dst=/work/.env,readonly',args)
            for forbidden in ('test-secret','docker.sock','/data/video-prototype','--privileged','--publish'):
                self.assertNotIn(forbidden,str(args))
            with self.assertRaises(ValueError):
                start('publish')
            self.assertEqual(env.read_text(),'test-secret')

    def test_verified_archive(self):
        data = io.BytesIO()
        sha = 'd'*40
        with tarfile.open(fileobj=data,mode='w:gz') as archive:
            for name in ('news_prototype/editorial_worker.py','news_prototype/../.env','handlers/other.py'):
                item = tarfile.TarInfo('Expertbot-'+sha+'/'+name)
                archive.addfile(item,io.BytesIO())
        reference = self.root/'expected'
        (reference/'news_prototype').mkdir(parents=True)
        (reference/'news_prototype/editorial_worker.py').touch()
        paper_job.unpack(io.BytesIO(data.getvalue()),self.root,sha,paper_job.fingerprint(reference))
        self.assertFalse((self.root/'.env').exists())
        self.assertFalse((self.root/'handlers').exists())
        with self.assertRaises(ValueError):
            (self.root/'other').mkdir()
            paper_job.unpack(io.BytesIO(data.getvalue()),self.root/'other',sha,'wrong')

    def test_worker_pages(self):
        source = self.root/'src/news_prototype'
        source.mkdir(parents=True)
        (source/'editorial_worker.py').write_text('''
import json,sys
from pathlib import Path
if sys.argv[1]=='trial':
    assert '--multi' in sys.argv and '--network' in sys.argv
    state=Path(sys.argv[sys.argv.index('--root')+1])
    (state/'trial.json').write_text(json.dumps(dict(result='preview')))
    (state/'preview.json').write_text(json.dumps(dict(messages=['один','два'])))
''')
        work = self.root/'work'
        digest = paper_job.fingerprint(source.parent)
        (work/'releases').mkdir(parents=True)
        source.parent.rename(work/'releases'/digest)
        (work/'venv/bin').mkdir(parents=True)
        (work/'venv/bin/python').symlink_to(sys.executable)
        real = subprocess.run
        def local(args,**kw):
            if 'pip' not in args:
                return real(args,**kw)
        with patch.object(paper_lab,'BASE',self.root), patch('subprocess.run',side_effect=local):
            paper_job.job(work,'a'*40,digest,'123','multi')
            self.assertEqual(paper_lab.read_result('123',0)['pages'],2)
            self.assertEqual(paper_lab.read_result('123',2)['text'],'два')
            with self.assertRaises(ValueError):
                paper_lab.read_result('../',1)
            self.assertEqual(paper_lab.read_result('124',1)['stage'],'unavailable')

    def test_host_program_uses_only_pinned_checkout(self):
        import base64
        import json
        import os
        import paper_control
        import verify_vm
        sha = 'e'*40
        def request(operation):
            data = json.dumps(dict(operation=operation,sha=sha,reply='fixture')).encode()
            paper_control.relay('paper:'+base64.b64encode(data).decode())
        def execute(ident,key,code,*,paper):
            self.assertTrue(paper)
            self.assertNotIn(key,code)
            compile(code,'host','exec')
            return 'running','{"stage":"started"}'
        with patch.dict(os.environ,GITHUB_SHA=sha,GITHUB_RUN_ID='77',LAB_ID='lab',LAB_KEY='private-test-key'), \
                patch.object(verify_vm,'execute',side_effect=execute) as vm, \
                patch('letter.encrypt',return_value='ok'),patch('letter.publish'):
            request('prepare')
            request('radar')
            request('catalogs')
            request('router-test')
            request('radar:2')
            with self.assertRaises(ValueError):
                request('radar:0')
            request('read:77:1')
            with self.assertRaises(ValueError):
                request('publish')
            self.assertEqual(vm.call_count,6)

    def test_install_keeps_previous_and_never_launches_timer(self):
        scope = {'__name__':'fixture'}
        folder = Path(__file__).parent
        exec((folder/'paper_job.py').read_text()+'\n'+(folder/'news_release.py').read_text(),scope)
        root = self.root/'news'
        root.mkdir(mode=0o700)
        (root/'bootstrap.lock').touch()
        old = root/'old/news_prototype'
        old.mkdir(parents=True)
        (old/'editorial_worker.py').touch()
        (old/'trial.sh').touch()
        (root/'news').symlink_to(old/'trial.sh')
        backup = self.root/'news-rollback-preprod1/restore'
        backup.mkdir(parents=True)
        (backup/'news').symlink_to(old/'trial.sh')
        (root/'state').mkdir()
        pause = root/'state/PAUSE'
        pause.touch()
        def unpack(stream,dest,*args):
            (dest/'news_prototype').mkdir()
            (dest/'news_prototype/trial.sh').touch()
        scope['unpack'] = unpack
        with patch('os.getloadavg',return_value=(0,0,0)), patch('shutil.disk_usage') as usage,patch('urllib.request.urlopen'),patch('subprocess.run') as run:
            usage.return_value.free=10*1024**3
            self.assertEqual(scope['install'](root,'a'*40,'x'),'active_or_paused')
            pause.unlink()
            self.assertEqual(scope['install'](root,'a'*40,'x'),'installed')
            self.assertEqual((root/'previous').resolve(),old/'trial.sh')
            self.assertTrue((root/'news').is_file())
            self.assertNotIn('timer-on',str(run.call_args_list))


class CourierUpdate(unittest.TestCase):
    def test_worker_requires_exact_checkout_after_patch(self):
        import hashlib
        from courier_install import updated_worker
        expected = (Path(__file__).resolve().parents[1]/'news_prototype/editorial_worker.py').read_bytes()
        digest = hashlib.sha256(expected).hexdigest()
        start = expected.index(b'            translation_stats = {}')
        end = expected.index(b"                intake = _load(root / 'search-plan.json')", start)
        region = expected[start:end].decode()
        old = expected[:start] + b'            translation_stats = {}\n' + expected[end:]
        self.assertNotEqual(old, expected)
        self.assertEqual(updated_worker(old, region, digest), expected)
        with self.assertRaises(ValueError):
            updated_worker(old+b'# drift', region, digest)
        with self.assertRaises(ValueError):
            updated_worker(old, region+' ', digest)
