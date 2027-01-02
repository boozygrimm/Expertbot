"""Studio-side pinned artist switch. No changes to queue, .env or shared release."""
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile

OLD_ART = '4590c6147a494237754e627b30a4fa1a6b3307560e13c8574ecbc767ed6a8de6'
OLD_RELEASE = 'courier.7a1f8ed23655e58342e2688818ee73b14e8866f1'


def install_art(root, action, source, packet):
    os.umask(0o077)
    private = root/'artist-private'
    private.mkdir(mode=0o700, exist_ok=True)
    if private.resolve() != private or private.stat().st_mode & 0o077 or private.stat().st_uid != os.getuid():
        return 'permissions'
    if action == 'address':
        return identity(private)
    old = root/OLD_RELEASE
    new = root/('artist.' + hashlib.sha256(source.encode()).hexdigest())
    link = root/'news'
    script = 'news_prototype/trial.sh'
    if not link.is_symlink() or link.resolve() not in (old/script, new/script):
        return 'release'
    if action == 'test':
        if link.resolve() != new/script:
            return 'release'
        with tempfile.TemporaryDirectory(dir=root) as tmp:
            result = subprocess.run([root/'venv/bin/python', '-E', '-s', '-c', STUDIO_TEST, tmp],
                                    cwd=new, capture_output=True, timeout=50)
            return 'tested' if result.returncode == 0 else 'failed'
    with tempfile.TemporaryDirectory(dir=root) as name:
        tmp = Path(name)
        if action == 'activate':
            if link.resolve() == new/script:
                return 'active'
            creds = decrypt(private, packet)
            account, token = creds['account'], creds['token']
            if not re.fullmatch('[a-fA-F0-9]{32}', account) or not re.fullmatch('[a-zA-Z0-9._~-]{20,512}', token):
                return 'invalid'
            env = dict(line.split('=', 1) for line in (root/'.env').read_text().splitlines() if '=' in line)
            if account.lower() in env['CLOUDFLARE_ACCOUNT_ID'].lower():
                return 'shared'
            work = tmp/'release'
            shutil.copytree(old, work, ignore=shutil.ignore_patterns('__pycache__'))
            art = work/'news_prototype/editorial_art.py'
            if hashlib.sha256(art.read_bytes()).hexdigest() != OLD_ART:
                return 'revision'
            art.write_text(source)
            (work/'.dedicated-art').touch()
            (tmp/'.env').write_text(f'CLOUDFLARE_ACCOUNT_ID={account}\nCLOUDFLARE_AI_TOKEN={token}\n')
            (tmp/'limit').write_text('48')
            # The staged release resolves its private directory inside this temp tree.
            (tmp/'artist-private').mkdir()
            for key in ('.env','limit'):
                (tmp/key).rename(tmp/'artist-private'/key)
            check = subprocess.run([root/'venv/bin/python','-E','-s','-c',
                'from news_prototype.editorial_art import Artist, accounts, read, Path; '
                'a=Artist(Path("state")); assert a.budget()==48 and len(accounts(read(a.private)))==1'],
                cwd=work, capture_output=True, timeout=15)
            if check.returncode:
                return 'import'
        with (root/'bootstrap.lock').open('rb') as lock:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                return 'busy'
            if link.resolve() != (old if action == 'activate' else new)/script:
                return 'changed'
            if action.startswith('limit:'):
                value = int(action.split(':')[1])
                if not 0 <= value <= 48:
                    return 'invalid'
                (tmp/'limit').write_text(str(value))
                (tmp/'limit').replace(private/'limit')
                return 'updated'
            queue = json.loads((root/'state/hourly.json').read_text())
            if any(s.get('state') == 'started' for s in queue['slots']):
                return 'busy'
            if action == 'activate':
                if new.exists():
                    return 'existing'
                for key in ('.env','limit'):
                    (tmp/'artist-private'/key).replace(private/key)
                work.rename(new)
                target = new
            elif action == 'rollback' and (old/script).is_file():
                target = old
            else:
                return 'invalid'
            (tmp/'news').symlink_to(target/script)
            (tmp/'news').replace(link)
            return 'active' if target == new else 'rolled_back'


STUDIO_TEST = '''
import asyncio, base64, io, os, sys
from pathlib import Path
from PIL import Image
from news_prototype.editorial_art import Artist

async def run():
    state = Path(sys.argv[1])/'state'
    state.mkdir()
    os.environ['NEWS_ART_ROOT'] = str(state)
    artist = Artist(state)
    assert artist.private and artist.enabled and artist.budget() > 0
    # Stable event with role < 3 exercises the reference-image path.
    post = dict(event='studio-check-2', scene='A newsroom desk with a newspaper and a blue coffee mug.')
    jpeg = await artist.draw(post)
    assert jpeg and artist.calls == 1 and artist.reason == 'generated'
    with Image.open(io.BytesIO(base64.b64decode(jpeg, validate=True))) as image:
        image.load()
        assert image.format == 'JPEG' and max(image.size) <= 800
    assert await artist.draw(post) == jpeg and artist.calls == 1 and artist.reason == 'cached'

asyncio.run(run())
'''
