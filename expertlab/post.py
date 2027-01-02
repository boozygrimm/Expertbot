"""One-shot client for non-sensitive ExpertLab project notes. Never redispatch on failure."""
import argparse
import base64
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time

import letter
import report


ENDPOINT = 'repos/boozygrimm/Expertbot/actions/workflows/expertlab-letter.yml/dispatches'


def dispatch(encoded):
    body = dict(ref='main', inputs={'letter':encoded}, return_run_details=True)
    raw = subprocess.check_output(['gh','api',ENDPOINT,'--method','POST','--input','-'],
                                  input=json.dumps(body).encode(),stderr=subprocess.PIPE,timeout=45)
    number = json.loads(raw)['workflow_run_id']
    if type(number) is not int or number <= 0:
        raise ValueError('missing run ID')
    return number


def collect(home):
    number = int((home/'run').read_text())
    sha = (home/'sha').read_text()
    if number <= 0 or not re.fullmatch('[a-f0-9]{40}',sha):
        raise ValueError('invalid receipt')
    subprocess.run(['gh','run','watch',str(number),'--exit-status','--repo','boozygrimm/Expertbot'],
                   stdout=subprocess.DEVNULL,stderr=subprocess.PIPE,check=True,timeout=300)
    reply = letter.fetch(number,sha,'reply')
    return letter.receive(home,(home/'request').read_text(),reply)


def send(home, action, data):
    sha = report.get('commits/main')['sha']
    cert = Path(__file__).with_name('letter-public.pem').read_text(encoding='ascii')
    msg = dict(action=action,data=data,reply=letter.identity(home),sent=int(time.time()),nonce=os.urandom(16).hex())
    if action in ('usage','drill'):
        packet = action+':'+base64.b64encode(msg['reply'].encode()).decode()
    elif action=='paper':
        # No secrets here: only a fixed operation, expected revision and public reply certificate.
        payload = dict(operation=data,sha=sha,reply=msg['reply'])
        packet = 'paper:'+base64.b64encode(json.dumps(payload).encode()).decode()
    else:
        packet = letter.encrypt(cert,msg)
    if len(packet)>8192:
        raise ValueError('oversized letter')
    (home/'request').write_text(packet)
    (home/'sha').write_text(sha)
    run = dispatch(packet)
    (home/'run').write_text(str(run))
    print('ExpertLab run',run,file=sys.stderr)
    return collect(home)


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action',choices=['drill','usage','pi','nim','providers','cf-radar','passport','artctl','bearer','artist','flux','cloud','cards','trail','show','remember','studio','storage','paper','rollback','resume'])
    parser.add_argument('operation',nargs='?')
    parser.add_argument('--home',type=Path)
    args = parser.parse_args()
    if args.action == 'resume':
        if not args.home or args.home.is_symlink() or args.home.stat().st_mode & 0o077:
            parser.error('expected a private recovery directory')
        print(json.dumps(collect(args.home),ensure_ascii=False))
        return
    if args.home:
        parser.error('--home only for resume')
    if args.action == 'paper':
        data = args.operation
        if not re.fullmatch(r'providers|catalogs|router-test|prepare|multi|study|heroes|radar(?::[1-6])?|warehouse|install|shadow-check|courier|mirror|recent|mandarin|duty|pause|start-alcocoola|(?:preview|private|stage):[0-9]{1,20}|(?:send|status):[0-9]{1,20}:[0-9a-f]{64}|read:[0-9]{1,20}:(?:[0-9]|1[0-9]|20)',data or ''):
            parser.error('paper prepare | multi | read:RUN:PAGE (0 for status)')
    elif args.action == 'artctl':
        data = args.operation
        if not re.fullmatch(r'activate|test|rollback|limit:(?:[0-9]|[1-3][0-9]|4[0-8])', data or ''):
            parser.error('artctl activate | test | rollback | limit:0..48')
    elif args.action=='rollback':
        data = args.operation or 'preprod1'
        if data not in ('preprod1','courier1'):
            parser.error('rollback preprod1 | courier1')
    elif args.action in ('flux', 'artist', 'bearer', 'passport', 'cf-radar'):
        args.action, data = 'cloud', ('probe' if args.action == 'flux' else args.action)
    elif args.action == 'pi':
        data = args.operation
        if not re.fullmatch(r'(plain|hint):(start|offline|[1-9][0-9]{7})', data or ''):
            parser.error('invalid pi turn')
    elif args.action == 'nim':
        data = args.operation or 'catalog'
        if data not in ('catalog','test'):
            parser.error('nim catalog | test')
    elif args.action in ('usage','drill'):
        data = 'usage'
    elif args.action == 'providers':
        data = 'presence'
    elif args.action == 'cloud':
        data = 'inventory'
    elif args.action in ('studio','storage'):
        data = 'storage' if args.action=='storage' else 'inventory'
        args.action = 'studio'
    else:
        data = json.load(sys.stdin) if args.action in ('cards','remember') else sys.stdin.read().strip()
    if not data or (args.action == 'trail' and len(data)>256) or (
            args.action == 'show' and not re.fullmatch('[a-f0-9]{32}',data)):
        parser.error('invalid input')
    home = Path(tempfile.mkdtemp(prefix='expertlab-post-'))
    try:
        print(json.dumps(send(home,args.action,data),ensure_ascii=False),flush=True)
    except BaseException:
        print('Не повторять отправку автоматически. Каталог для проверки:',home,file=sys.stderr)
        raise
    shutil.rmtree(home)


if __name__ == '__main__':
    try:
        main()
    except Exception as exc:
        sys.exit('ExpertLab post: '+type(exc).__name__)
