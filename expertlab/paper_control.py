"""Trusted main only. Send public job parameters and encrypt the limited result."""
import base64
import hashlib
import json
import os
from pathlib import Path
import re

import letter
import paper_job
import verify_vm


def relay(packet):
    item = json.loads(base64.b64decode(packet.removeprefix('paper:'),validate=True))
    args = item['operation'].split(':')
    folder = Path(__file__).parent
    sha, run = os.environ['GITHUB_SHA'], os.environ['GITHUB_RUN_ID']
    if item['sha']!=sha or not re.fullmatch('[0-9a-f]{40}',sha):
        raise ValueError('revision changed')
    program = (folder/'paper_lab.py').read_text()
    if args in (['prepare'],['multi'],['study'],['heroes']):
        digest = paper_job.fingerprint(folder.parent)
        job = (folder/'paper_job.py').read_text()
        if args in (['study'],['heroes']):
            job = 'STUDY='+repr((folder/('language_trial.py' if args==['study'] else 'heroes_trial.py')).read_text())+'\n'+job
        task = f'launch({args[0]!r},{sha!r},{digest!r},{run!r},{job!r})'
    elif re.fullmatch(r'(?:preview|private|stage):[0-9]{1,20}|(?:send|status):[0-9]{1,20}:[0-9a-f]{64}',item['operation']):
        remote = (folder/'paper_receiver.py').read_text()
        remote += '\nSOURCE='+repr(remote)
        transport = (folder/'studio.py').read_text()+'\n'+(folder/'paper_transport.py').read_text()
        transport += f'\nprint(json.dumps(transfer({remote!r})))'
        program = (folder/'paper_delivery.py').read_text()
        expected = args[2] if len(args)==3 else ''
        task = f'deliver({args[1]!r},{args[0]!r},{expected!r},{transport!r})'
    elif len(args)==3 and args[0]=='read' and re.fullmatch('[0-9]{1,20}',args[1]):
        task = f'read_result({args[1]!r},{int(args[2])!r})'
    else:
        raise ValueError('invalid operation')
    code = program + f'\nos.umask(0o077)\nprint(json.dumps({task},ensure_ascii=False))'
    _, output = verify_vm.execute(os.environ['LAB_ID'],os.environ['LAB_KEY'],code,paper=True)
    encoded = letter.encrypt(item['reply'],dict(request=hashlib.sha256(packet.encode()).hexdigest(),
                                               rows=[json.loads(output)]))
    letter.publish('reply',encoded)
