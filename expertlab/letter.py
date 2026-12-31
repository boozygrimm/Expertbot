"""Private recall over an owner-only relay. Only CMS envelopes cross the relay."""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import sys
import tempfile
import time


def openssl(*args, data=b''):
    return subprocess.run(['/usr/bin/openssl', *args], input=data, capture_output=True,
                          check=True, timeout=25).stdout


def identity(home):
    if home.is_symlink() or home.stat().st_mode & 0o077:
        raise ValueError('private directory required')
    if not (home/'keys').exists():
        with tempfile.TemporaryDirectory(dir=home) as tmp:
            folder = Path(tmp)
            openssl('req','-x509','-newkey','rsa:3072','-noenc','-days','3650','-subj','/CN=ExpertLab',
                    '-keyout',folder/'key','-out',folder/'cert')
            folder.rename(home/'keys')
    keys = home/'keys'
    if keys.is_symlink() or any((keys/name).is_symlink() for name in ('key','cert')):
        raise ValueError('invalid key directory')
    return (keys/'cert').read_text()


def encrypt(cert, message):
    with tempfile.NamedTemporaryFile() as f:
        f.write(cert.encode('ascii'))
        f.flush()
        raw = openssl('cms','-encrypt','-binary','-outform','DER','-aes-256-gcm','-recip',f.name,
                      '-keyopt','rsa_padding_mode:oaep','-keyopt','rsa_oaep_md:sha256',
                      data=json.dumps(message,ensure_ascii=False).encode())
    return base64.b64encode(raw).decode()


def decrypt(home, encoded):
    return json.loads(openssl('cms','-decrypt','-binary','-inform','DER','-inkey',home/'keys/key',
                              '-recip',home/'keys/cert',data=base64.b64decode(encoded,validate=True)))


def ask(home, cert, query):
    if query != '52919852950':
        raise ValueError('invalid question')
    msg = dict(query=query,reply=identity(home),sent=int(time.time()),nonce=os.urandom(16).hex())
    return encrypt(cert,msg)


def receive(home, request, response):
    answer = decrypt(home,response)
    if answer['request'] != hashlib.sha256(request.encode()).hexdigest():
        raise ValueError('wrong request')
    return answer['rows']


def serve(root, encoded, recall):
    home = root/'.attic'
    if not encoded:
        return base64.b64encode(identity(home).encode()).decode()
    if home.is_symlink() or home.stat().st_mode & 0o077:
        raise ValueError('private directory required')
    msg = decrypt(home,encoded)
    if set(msg) != {'query','reply','sent','nonce'} or not -60 <= time.time()-msg['sent'] <= 900:
        raise ValueError('expired or invalid')
    if msg['query'] != '52919852950':
        raise ValueError('invalid query')
    path = home/'memory.sqlite'
    if path.is_symlink() or not path.is_file():
        raise ValueError('no notebook')
    with sqlite3.connect(path.resolve().as_uri()+'?mode=ro',uri=True) as db:
        db.row_factory = sqlite3.Row
        db.execute('BEGIN')
        rows = [row for row in recall(db,msg['query'])
                if row['source'] == 'workshop:20261231T065931000000Z-52919852950']
        if len(rows) != 1:
            raise ValueError('missing first light')
        rows = [{k: rows[0][k] for k in ('source','question','episode')}]
    db.close()
    return encrypt(msg['reply'],dict(request=hashlib.sha256(encoded.encode()).hexdigest(), rows=rows))


def relay(encoded):
    import verify_vm as vm
    if len(encoded)>8192 or not re.fullmatch('[A-Za-z0-9+/=]*',encoded):
        raise ValueError('bad input')
    folder = Path(__file__).parent
    # No file from the guest is executed. Both sources come from trusted main.
    code = "__name__='worker'\n" + (folder/'attic.py').read_text() + '\n' + Path(__file__).read_text()
    code += f"\nos.umask(0o077)\nprint(serve(Path('/data/expertlab'), {encoded!r}, recall))"
    _, output = vm.execute(os.environ['LAB_ID'],os.environ['LAB_KEY'],code)
    payload = output.strip()
    if not 1 <= len(payload) <= 48000:
        raise ValueError('invalid size')
    base64.b64decode(payload,validate=True)
    mode = 'reply' if encoded else 'address'
    print('::notice title=ExpertLab::letter-v1',mode,os.environ['GITHUB_SHA'],
          os.environ['GITHUB_RUN_ID'],os.environ['GITHUB_RUN_ATTEMPT'],payload)


def fetch(number, sha, mode):
    import report
    run = report.get(f'actions/runs/{number}')
    if (run['path'] != '.github/workflows/expertlab-letter.yml' or run['event'] != 'workflow_dispatch'
            or run['head_branch'] != 'main' or run['head_sha'] != sha or run['conclusion'] != 'success'
            or any(run[k]['login'] != 'boozygrimm' for k in ('actor','triggering_actor'))):
        raise ValueError('unexpected run')
    attempt = run['run_attempt']
    job, = report.pages(f'actions/runs/{number}/attempts/{attempt}/jobs','jobs')
    if job['name'] != 'ExpertLab / letter' or job['conclusion'] != 'success':
        raise ValueError('unexpected job')
    check = int(job['check_run_url'].split('/')[-1])
    prefix = f'letter-v1 {mode} {sha} {number} {attempt} '
    value, = (item['message'][len(prefix):] for item in report.pages(f'check-runs/{check}/annotations')
              if item['annotation_level']=='notice' and item['message'].startswith(prefix))
    return value


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument('action',choices=['relay','ask','read'])
    parser.add_argument('--run',type=int)
    parser.add_argument('--sha')
    parser.add_argument('--home',type=Path)
    args = parser.parse_args()
    if args.action == 'relay':
        relay(os.environ['LETTER'])
        return
    if not args.run or not args.home or not re.fullmatch('[0-9a-f]{40}',args.sha or ''):
        parser.error('need --home --run --sha')
    home = args.home
    if args.action == 'ask':
        cert = base64.b64decode(fetch(args.run,args.sha,'address'),validate=True).decode('ascii')
        home.mkdir(mode=0o700)
        encoded = ask(home,cert,sys.stdin.read().strip())
        (home/'request').write_text(encoded)
        body = json.dumps({'ref':'main','inputs':{'letter':encoded}})
        subprocess.run(['gh','api','repos/boozygrimm/Expertbot/actions/workflows/expertlab-letter.yml/dispatches',
                        '--method','POST','--input','-'],input=body.encode(),check=True)
    else:
        reply = fetch(args.run,args.sha,'reply')
        print(json.dumps(receive(home,(home/'request').read_text(),reply),ensure_ascii=False))


if __name__ == '__main__':
    try:
        sys.path.insert(0,str(Path(__file__).resolve().parent))
        main()
    except Exception as exc:
        sys.exit('ExpertLab letter: '+type(exc).__name__)
