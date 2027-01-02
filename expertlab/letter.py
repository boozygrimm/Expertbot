"""Private recall over an owner-only relay. Only CMS envelopes cross the relay."""
import argparse
from contextlib import closing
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


def transact(db, msg, recall):
    if 'query' in msg:
        if msg['query'] != '52919852950':
            raise ValueError('invalid query')
        rows = [row for row in recall(db,msg['query'])
                if row['source'] == 'workshop:20261231T065931000000Z-52919852950']
        if len(rows) != 1:
            raise ValueError('missing first light')
        return [{k: rows[0][k] for k in ('source','question','episode')}]

    action, data = msg['action'], msg['data']
    if action == 'trail':
        if not isinstance(data,str) or not 1 <= len(data) <= 256:
            raise ValueError('invalid search')
        return list(trail(db,data))
    if action == 'show':
        return [entry(db,data)]
    if action != 'remember' or not isinstance(data,dict):
        raise ValueError('unsupported operation')
    nonce = msg['nonce']
    if not re.fullmatch('[0-9a-f]{32}',nonce):
        raise ValueError('invalid delivery ID')
    fingerprint = hashlib.sha256(json.dumps(data,sort_keys=True).encode()).hexdigest()
    db.execute('''CREATE TABLE IF NOT EXISTS deliveries (
        nonce TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, memory TEXT NOT NULL)''')
    old = db.execute('SELECT fingerprint,memory FROM deliveries WHERE nonce=?',(nonce,)).fetchone()
    if old:
        if old[0] != fingerprint:
            raise ValueError('conflicting delivery')
        key = old[1]
        entry(db,key)  # A deleted memory must not be recreated or reported as live.
    else:
        key = remember(db,data)
        db.execute('INSERT INTO deliveries VALUES (?,?,?)',(nonce,fingerprint,key))
    return [{'id':key}]


def serve(root, encoded, recall):
    home = root/'.attic'
    if not encoded:
        return base64.b64encode(identity(home).encode()).decode()
    if home.is_symlink() or home.stat().st_mode & 0o077:
        raise ValueError('private directory required')
    msg = decrypt(home,encoded)
    fields = set(msg) - {'reply','sent','nonce'}
    if fields not in ({'query'}, {'action','data'}) or not -60 <= time.time()-msg['sent'] <= 900:
        raise ValueError('expired or invalid')
    if msg.get('action')=='rollback' and msg.get('data') in ('preprod1','courier1'):
        result = vault(root,msg['data'],SNAPSHOT_SOURCE)
        return encrypt(msg['reply'],dict(request=hashlib.sha256(encoded.encode()).hexdigest(),rows=[result]))
    if msg.get('action') == 'studio' and msg.get('data') in ('inventory','storage'):
        return encrypt(msg['reply'],dict(request=hashlib.sha256(encoded.encode()).hexdigest(),
                                         rows=[studio_inventory(root, msg['data']=='storage')]))
    if msg.get('action') == 'pi' and re.fullmatch(r'(plain|hint):(start|offline|[1-9][0-9]{7})', msg['data']):
        return encrypt(msg['reply'], dict(request=hashlib.sha256(encoded.encode()).hexdigest(),
                                          rows=[nim_trial(root, False, msg['data'])]))
    if msg.get('action') == 'nim' and msg.get('data') in ('catalog', 'test'):
        return encrypt(msg['reply'], dict(request=hashlib.sha256(encoded.encode()).hexdigest(),
                                          rows=[nim_trial(root, msg['data'] == 'test')]))
    if msg.get('action') == 'providers' and msg.get('data') == 'presence':
        return encrypt(msg['reply'], dict(request=hashlib.sha256(encoded.encode()).hexdigest(),
                                          rows=[provider_presence(root, PRESENCE_SOURCE)]))
    if msg.get('action') == 'artctl' and re.fullmatch(r'activate|test|rollback|limit:(?:[0-9]|[1-3][0-9]|4[0-8])', msg['data']):
        return encrypt(msg['reply'], dict(request=hashlib.sha256(encoded.encode()).hexdigest(),
                                          rows=[dict(artist=deliver_artist(root, msg['data'], msg['nonce']))]))
    if msg.get('action') == 'cloud' and msg.get('data') in ('inventory', 'probe', 'artist', 'bearer', 'passport', 'cf-radar'):
        return encrypt(msg['reply'], dict(request=hashlib.sha256(encoded.encode()).hexdigest(),
                                          rows=[cloud_inventory(root, msg['data'] == 'probe', msg['data'] == 'artist', msg['data'] == 'bearer', msg['nonce'], msg['data'] == 'passport', msg['data'] == 'cf-radar')]))
    if msg.get('action') == 'cards':
        request = msg['data']
        if request['op'] not in ('seed', 'change', 'page', 'status'):
            raise ValueError('unsupported registry operation')
        path = home/'cards.sqlite'
        if request['op'] == 'status':
            rows = dict(exists=path.exists())
            if rows['exists']:
                events = registry(path, {'op':'export'})['events']
                rows.update(cards=len(replay(events)), events=len(events))
        else:
            rows = registry(path, request, inventory() if request['op']=='seed' else None)
        return encrypt(msg['reply'], dict(request=hashlib.sha256(encoded.encode()).hexdigest(), rows=rows))
    path = home/'memory.sqlite'
    if path.is_symlink() or not path.is_file():
        raise ValueError('no notebook')
    writing = msg.get('action') == 'remember'
    uri = path.resolve().as_uri() + ('?mode=rw' if writing else '?mode=ro')
    with closing(sqlite3.connect(uri,uri=True)) as db, db:
        db.row_factory = sqlite3.Row
        db.execute('PRAGMA foreign_keys=ON')
        db.execute('BEGIN IMMEDIATE' if writing else 'BEGIN')
        rows = transact(db,msg,recall)
        response = encrypt(msg['reply'],dict(request=hashlib.sha256(encoded.encode()).hexdigest(), rows=rows))
        if len(response)>38000:
            raise ValueError('response too large')
    return response


def relay(encoded):
    import verify_vm as vm
    if len(encoded)>8192 or not re.fullmatch('[A-Za-z0-9+/=]*',encoded):
        raise ValueError('bad input')
    folder = Path(__file__).parent
    # No file from the guest is executed. Both sources come from trusted main.
    code = "__name__='worker'\n" + (folder/'studio.py').read_text() + '\n' + (folder/'attic.py').read_text() + '\n' + Path(__file__).read_text()
    code += chr(10) + (folder/'nim_trial.py').read_text()
    code += chr(10) + (folder/'cloud_inventory.py').read_text()
    code += chr(10) + (folder/'cloud_passport.py').read_text()
    code += '\n' + (folder/'cards.py').read_text() + '\n' + (folder/'cards_seed.py').read_text()
    code += '\n'+(folder/'news_vault.py').read_text()+'\nSNAPSHOT_SOURCE='+repr((folder/'news_snapshot.py').read_text())
    import ast
    tree = ast.parse((folder/'radar_trial.py').read_text())
    cases = ast.literal_eval(next(n.value for n in tree.body if isinstance(n, ast.Assign) and
                                  isinstance(n.targets[0], ast.Name) and n.targets[0].id == 'CASES'))
    if len(cases) != 4 or any(len(c[2]) > 400 for c in cases):
        raise ValueError('unexpected controls')
    code += '\n' + (folder/'cloud_radar.py').read_text() + '\nCF_CONTROLS=' + repr([c[2] for c in cases])
    helpers = Path(__file__).read_text().split('def ask(')[0]
    code += '\n' + (folder/'artist_delivery.py').read_text()
    code += '\nART_INSTALL=' + repr(helpers + (folder/'artist_install.py').read_text())
    code += '\nART_SOURCE=' + repr((folder.parent/'news_prototype/editorial_art.py').read_text())
    presence = (folder/'provider_presence.py').read_text()
    code += '\n' + presence + '\nPRESENCE_SOURCE=' + repr(presence.split('def provider_presence(')[0])
    # Compress trusted checkout sources only. The request stays outside the bundle.
    import lzma
    bundle = base64.b85encode(lzma.compress(code.encode(), preset=4)).decode('ascii')
    code = f'import base64,lzma\nexec(lzma.decompress(base64.b85decode({bundle!r})))'
    code += f"\nos.umask(0o077)\nprint(serve(Path('/data/expertlab'), {encoded!r}, recall))"
    _, output = vm.execute(os.environ['LAB_ID'],os.environ['LAB_KEY'],code)
    payload = output.strip()
    if not 1 <= len(payload) <= 38000:
        raise ValueError('invalid size')
    base64.b64decode(payload,validate=True)
    mode = 'reply' if encoded else 'address'
    publish(mode,payload)


def publish(mode, payload):
    if not 1 <= len(payload) <= 38000:
        raise ValueError("limit of ten annotations per step")
    stamp = f"{mode} {os.environ['GITHUB_SHA']} {os.environ['GITHUB_RUN_ID']} {os.environ['GITHUB_RUN_ATTEMPT']}"
    # Checks truncates a single annotation at 4096 characters.
    parts = [payload[i:i+3800] for i in range(0,len(payload),3800)]
    if len(parts)==1:
        print('::notice title=ExpertLab::letter-v1',stamp,payload)
        return
    digest = hashlib.sha256(payload.encode()).hexdigest()
    for index, part in enumerate(parts):
        print('::notice title=ExpertLab::letter-v2',stamp,index,len(parts),digest,part)


def assemble(items, stamp):
    single = 'letter-v1 '+stamp+' '
    multi = 'letter-v2 '+stamp+' '
    parts = {}
    expected = None
    for item in items:
        if item['annotation_level'] != 'notice':
            continue
        message = item['message']
        if message.startswith(single):
            index, total, digest, part = 0, 1, None, message[len(single):]
        elif message.startswith(multi):
            i, n, digest, part = message[len(multi):].split(' ')
            index, total = int(i), int(n)
            if not 2 <= total <= 10:
                raise ValueError('invalid part count')
        else:
            continue
        if index in parts or not 0 <= index < total or expected not in (None,(total,digest)):
            raise ValueError('inconsistent letter')
        parts[index] = part
        expected = total,digest
    if not expected or len(parts) != expected[0]:
        raise ValueError('missing letter parts')
    value = ''.join(parts[i] for i in range(len(parts)))
    if not 1 <= len(value) <= 38000 or (expected[1] and hashlib.sha256(value.encode()).hexdigest()!=expected[1]):
        raise ValueError('damaged letter')
    base64.b64decode(value,validate=True)
    return value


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
    return assemble(report.pages(f'check-runs/{check}/annotations'), f'{mode} {sha} {number} {attempt}')


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument('action',choices=['relay','ask','read','remember','trail','show','retry'])
    parser.add_argument('--run',type=int)
    parser.add_argument('--sha')
    parser.add_argument('--home',type=Path)
    args = parser.parse_args()
    if args.action == 'relay':
        raw = os.environ['LETTER']
        if raw.startswith('drill:'):
            from rehearsal import relay as drill_relay
            drill_relay(raw)
        elif raw.startswith('usage:'):
            from box_usage import relay as usage_relay
            usage_relay(raw)
        elif raw.startswith('paper:'):
            from paper_control import relay as paper_relay
            paper_relay(raw)
        else:
            relay(raw)
        return
    if not args.run or not args.home or not re.fullmatch('[0-9a-f]{40}',args.sha or ''):
        parser.error('need --home --run --sha')
    home = args.home
    if args.action != 'read':
        import report
        cert = base64.b64decode(fetch(args.run,args.sha,'address'),validate=True).decode('ascii')
        if args.action == 'retry':
            encoded = (home/'request').read_text()
        else:
            home.mkdir(mode=0o700)
            if args.action == 'ask':
                encoded = ask(home,cert,sys.stdin.read().strip())
            else:
                data = json.load(sys.stdin) if args.action == 'remember' else sys.stdin.read().strip()
                encoded = encrypt(cert, dict(action=args.action,data=data,reply=identity(home),
                                             sent=int(time.time()),nonce=os.urandom(16).hex()))
            if len(encoded)>8192:
                raise ValueError('request too large')
            (home/'request').write_text(encoded)
        if report.get('commits/main')['sha'] != args.sha:
            raise ValueError('main changed')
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
