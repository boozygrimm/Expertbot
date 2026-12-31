"""Fixed, non-mutating notebook check. No dispatch inputs, shell or PR code."""
import base64
import hashlib
from pathlib import Path
import http.client
import json
import os
import re
import sys

# Read only the original record and its copy. Never run software from the VM.
CHECK = r'''
import hashlib, json, os, pathlib, sys
root = pathlib.Path('/data/expertlab')
key = '20261231T023724905677Z-e746b5ef589942b8baaecbdccac8fe0f'
sha = '2e06939a644fe8f05e844b2ce7d2fe33de042e98'
digest = '9df35219aad0fd5ac7f8f50e3c1f25714257ed45b2419e6e3b7d8f27bfb3d108'
def read(path, limit):
    if path.resolve() != path or not path.is_file():
        sys.exit(2)
    with path.open('rb') as f:
        return f.read(limit + 1)
if os.getuid() == 0 or root.stat().st_uid != os.getuid():
    sys.exit(3)
record = json.loads(read(root/'research'/(key+'.json'), 65536))
if (record['id'] != key or record['sha'] != sha or record['project'] != 'ExpertLab'
        or record['files'] != [dict(name='workshop.py', size=5028, sha256=digest)]):
    sys.exit(4)
data = read(root/'artifacts'/key/'workshop.py', 5028)
if len(data) != 5028 or hashlib.sha256(data).hexdigest() != digest:
    sys.exit(5)
print('verified-v1')
'''


CARD = Path(__file__).with_name('beacon.py').read_text(encoding='utf8')
SHA256 = 'f215054f6ee033d818209e3ea13ee733b3c7914b37261ee926f4e5733406a540'


def decode(encoded):
    raw = base64.b64decode(encoded, validate=True)
    if len(raw) != 246 or hashlib.sha256(raw).hexdigest() != SHA256:
        raise ValueError('Unexpected card')
    return raw


def notice(kind, before, after, raw):
    print('::notice title=ExpertLab::expertlab-png-v1', kind, os.environ['GITHUB_SHA'],
          os.environ['GITHUB_RUN_ID'], os.environ['GITHUB_RUN_ATTEMPT'], before, after,
          base64.b64encode(raw).decode('ascii'))


def request(method, ident, key, data=None):
    conn = http.client.HTTPSConnection('api.instabox.sh', timeout=115)
    try:
        path = '/v1/machines/' + ident
        body = None if data is None else json.dumps(data)
        conn.request(method, path if data is None else path+'/exec', body=body,
                     headers={'X-API-Key': key, 'Content-Type': 'application/json'})
        response = conn.getresponse()
        if response.status != 200:
            raise SystemExit(f'InstaBox HTTP {response.status}; no automatic retry')
        raw = response.read(262145)
        if len(raw) > 262144:
            raise SystemExit('Oversized response')
        return json.loads(raw)
    finally:
        conn.close()


def execute(ident, key, program, *, paper=False):
    if not re.fullmatch(r'm_[a-z2-7]{26}', ident) or not key:
        raise SystemExit('Invalid environment configuration')
    machine = request('GET', ident, key)
    if machine.get('id') != ident or machine.get('name') != 'expertlab':
        raise SystemExit('Unexpected machine')
    if machine.get('state') not in ('running', 'suspended'):
        raise SystemExit('Machine unavailable')
    argv = ['/usr/bin/python3', '-I', '-S', '-c', program]
    if paper:
        if machine.get('guestUser') != 'user':
            raise SystemExit('Expected Docker host user')
    elif machine.get('guestUser') == 'user':
        argv = ['/usr/bin/sudo', '-n', '-u', 'expertlab', '--'] + argv
    elif machine.get('guestUser') != 'expertlab':
        raise SystemExit('Unknown guest user')
    result = request('POST', ident, key, {'argv': argv})
    if (result.get('exitCode') != 0 or result.get('stderr') or result.get('truncated')
            or result.get('timedOut')):
        raise SystemExit('ExpertLab execution failed')
    return machine['state'], result.get('stdout', '')


def verify(ident, key):
    before, output = execute(ident, key, CHECK + '\n' + CARD)
    if not output.startswith('verified-v1\n'):
        raise SystemExit('Notebook verification failed')
    raw = decode(output.split('\n', 1)[1].removesuffix('\n'))
    after = request('GET', ident, key)
    if after.get('id') != ident or after.get('name') != 'expertlab' or after.get('state') != 'running':
        raise SystemExit('Running state not confirmed')
    return before, after['state'], raw


if __name__ == '__main__':
    try:
        if sys.argv[1:] == ['--hosted']:
            notice('hosted', 'na', 'na', decode(sys.stdin.read().strip()))
            sys.exit(0)
        notice('notebook', *verify(os.environ['LAB_ID'], os.environ['LAB_KEY']))
        print('::notice title=ExpertLab::expertlab-v1 notebook', os.environ['GITHUB_SHA'],
              os.environ['GITHUB_RUN_ID'], os.environ['GITHUB_RUN_ATTEMPT'])
    except Exception:
        sys.exit('InstaBox transport or response error; result unknown')
