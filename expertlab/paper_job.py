"""Runs inside the disposable newspaper container, never on the studio host."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tarfile
import tempfile
import urllib.request


DEPS = ('aiohttp>=3.10,<4','requests>=2.31,<3','Pillow>=10,<14')


def selected(name):
    return name in ('key_rotation.py','handlers/__init__.py','handlers/search_api.py',
                    'handlers/image_providers.py','news_prototype/alkokula.jpg','news_prototype/trial.sh') or bool(
        re.fullmatch(r'news_prototype/[A-Za-z0-9_]+\.py',name))


def fingerprint(folder):
    files = sorted(p for d in ('news_prototype','handlers','.') for p in (folder/d).glob('*')
                   if selected(p.relative_to(folder).as_posix()))
    hashes = [(p.relative_to(folder).as_posix(),hashlib.sha256(p.read_bytes()).hexdigest()) for p in files]
    if not any(n=='news_prototype/editorial_worker.py' for n,_ in hashes):
        raise ValueError('incomplete checkout')
    return hashlib.sha256(json.dumps(hashes).encode()).hexdigest()


def unpack(stream, folder, sha, expected):
    with tarfile.open(fileobj=stream,mode='r|gz') as archive:
        for item in archive:
            prefix, _, name = item.name.partition('/')
            if not selected(name):
                continue
            if prefix != 'Expertbot-'+sha or not item.isfile() or item.size > 8_000_000:
                raise ValueError('invalid release')
            dest = folder/name
            dest.parent.mkdir(exist_ok=True)
            with dest.open('xb') as out:
                out.write(archive.extractfile(item).read())
    if fingerprint(folder)!=expected:
        raise ValueError('wrong revision')


def job(root, sha, expected, run, mode):
    output = root/'results'/run
    output.mkdir(parents=True)
    def save(data):
        tmp = output/'pending'
        tmp.write_text(json.dumps(dict(data,sha=sha,run=run),ensure_ascii=False))
        tmp.replace(output/'report.json')
    stage = 'download'
    try:
        save(dict(stage=stage))
        code = root/'releases'/expected
        if not code.exists():
            code.parent.mkdir(exist_ok=True)
            with tempfile.TemporaryDirectory(dir=code.parent) as staging:
                release = Path(staging)/'src'
                release.mkdir()
                with urllib.request.urlopen('https://codeload.github.com/boozygrimm/Expertbot/tar.gz/'+sha,timeout=45) as src:
                    unpack(src,release,sha,expected)
                release.rename(code)
        if fingerprint(code)!=expected:
            raise ValueError('cached release changed')
        stage = 'dependencies'
        save(dict(stage=stage))
        py = root/'venv/bin/python'
        if not py.is_file():
            subprocess.run([sys.executable,'-m','venv',root/'venv'],check=True)
        subprocess.run([py,'-m','pip','--isolated','install','--disable-pip-version-check',
                        '--only-binary=:all:',*DEPS],check=True,timeout=180)
        stage = 'check'
        save(dict(stage=stage))
        command = [py,'-m','news_prototype.editorial_worker']
        subprocess.run([*command,'check'],cwd=code,check=True,timeout=30)
        if mode=='prepare':
            save(dict(stage='ready'))
            return
        if mode in ('study','heroes','radar','catalogs','router-test'):
            subprocess.run([py,'-I','-c',STUDY,output],cwd=code,timeout=950,check=True)
            return
        stage = 'multi'
        save(dict(stage=stage))
        state = root/'state'
        state.mkdir(exist_ok=True)
        result = subprocess.run([*command,'trial','--root',state,'--key-dir',root/'config',
                                 '--network','--multi'],cwd=code,timeout=900)
        if result.returncode:
            save(dict(stage='failed',at=stage,error='worker_exit',code=result.returncode))
            return
        report = json.loads((state/'trial.json').read_text())
        posts = []
        if report['result']=='preview':
            posts = json.loads((state/'preview.json').read_text())['messages']
        for i,text in enumerate(posts,1):
            (output/f'{i}.txt').write_text(text)
        save(dict(stage='done',result=report['result'],pages=len(posts),
                  missing_images=report.get('preview',{}).get('channel',{}).get('missing_images',{}),
                  seconds=report.get('seconds'),gemini=report.get('gemini',{}),
                  stats=report.get('preview',{}).get('stats',{}),skipped=report.get('skipped',{})))
    except Exception as exc:
        save(dict(stage='failed',at=stage,error=type(exc).__name__))
        raise


if __name__=='__main__':
    os.umask(0o077)
    job(Path('/work'),*sys.argv[1:])
