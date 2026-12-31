"""Studio guest: offline rollback copy plus a sealed portable core, no Telegram or deployment."""
import base64
import fcntl
import hashlib
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import tempfile
import zlib

ROOT = Path('/data/expertbot-news-trial')
CORE = ('.env','paper-shadow.db','state/channel-delivery.db','state/editorial.db','lab-private.db',
        'state/channel.json','state/tone.json','state/gemini.json','state/watch.json',
        'state/automatic.json','state/hourly.json','state/PAUSE','writer-position.json')


def check_db(path):
    db = sqlite3.connect(path.as_uri()+'?mode=ro',uri=True)
    try:
        if db.execute('PRAGMA integrity_check').fetchall()!=[('ok',)]:
            raise ValueError('integrity')
        if path.name=='channel-delivery.db':
            return db.execute("SELECT count(*) FROM posts WHERE status='sent'").fetchone()[0]
        return 0
    finally:
        db.close()


def manifest(root):
    result = {}
    for path in root.rglob('*'):
        name = str(path.relative_to(root))
        if path.is_symlink():
            result[name] = ('link',os.readlink(path))
        elif path.is_file():
            with path.open('rb') as f:
                result[name] = hashlib.file_digest(f,'sha256').hexdigest()
        elif not path.is_dir():
            raise ValueError('special')
    return result


def snapshot(root,folder,cert):
    if root.resolve()!=root or root.stat().st_uid!=os.getuid() or root.stat().st_mode & 0o077:
        raise ValueError('root')
    if shutil.disk_usage(root).free < 512*1024**2:
        raise ValueError('space')
    with (root/'bootstrap.lock').open('rb') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        if not folder.exists():
            with tempfile.TemporaryDirectory(dir=root.parent) as tmp:
                staging = Path(tmp)/'snapshot'
                staging.mkdir(mode=0o700)
                restored = staging/'restore'
                before = manifest(root)
                shutil.copytree(root,restored,symlinks=True)
                if manifest(restored)!=before or manifest(root)!=before:
                    raise ValueError('changed')
                files = {}
                sent = 0
                for name in CORE:
                    p = restored/name
                    if p.resolve()!=p:
                        raise ValueError('link')
                    if not p.exists():
                        continue
                    if name.endswith('.db'):
                        sent += check_db(p)
                        with sqlite3.connect(p.as_uri()+'?mode=ro',uri=True) as src, sqlite3.connect(staging/p.name) as dest:
                            src.backup(dest)
                        p = staging/p.name
                    files[name] = base64.b64encode(p.read_bytes()).decode()
                if not {'.env','state/channel-delivery.db','state/editorial.db'}<=files.keys():
                    raise ValueError('incomplete')
                (staging/'cert').write_text(cert)
                sealed = staging/'core.cms'
                subprocess.run(['/usr/bin/openssl','cms','-encrypt','-binary','-outform','DER','-aes-256-gcm',
                                '-recip',staging/'cert','-keyopt','rsa_padding_mode:oaep','-keyopt','rsa_oaep_md:sha256',
                                '-out',sealed],input=zlib.compress(json.dumps(files).encode()),capture_output=True,check=True)
                report = dict(size=sealed.stat().st_size,digest=hashlib.sha256(sealed.read_bytes()).hexdigest(),
                              files=len(before),sent=sent,core=len(files),auto='state/automatic.json' in files,
                              queued='state/hourly.json' in files,paused='state/PAUSE' in files)
                (staging/'report').write_text(json.dumps(report))
                staging.rename(folder)
    return json.loads((folder/'report').read_text())


def run(tag,cert,offset):
    os.umask(0o077)
    folder = ROOT.parent/('news-rollback-'+tag)
    if folder.resolve()!=folder:
        raise ValueError('folder')
    if offset<0:
        return snapshot(ROOT,folder,cert)
    with (folder/'core.cms').open('rb') as f:
        f.seek(offset)
        return dict(chunk=base64.b64encode(f.read(36000)).decode())
