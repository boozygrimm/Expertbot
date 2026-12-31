"""Install an isolated copy of the running edition; switch under its lock."""
import fcntl
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import tempfile
import time
import urllib.request


def activate(root, files, sha):
    os.umask(0o077)
    state = root/'state'
    status = state/'courier.json'
    news = root/'news'
    dest = root/('courier.'+sha)
    if news.resolve()==dest/'news_prototype/trial.sh':
        return json.loads(status.read_text()) if status.exists() else dict(result='installed')
    if root.resolve()!=root or not news.is_symlink() or (state/'PAUSE').exists():
        return dict(error='path')
    old = news.resolve().parent.parent
    upgrade = old.name=='courier.4c86147d5c0038c97d8cecaed768fb212e5df1d0'
    if old.parent!=root or not (upgrade or old.name.startswith('release.')):
        return dict(error='release')
    key = studio_key(root.parent/'video-prototype/.env', b'Expertbot/paper-delivery/v1')
    request = urllib.request.Request('https://expertbot-mgiw.onrender.com/paper-delivery',data=b'{}',
              headers={'Authorization':'Bearer '+key,'Content-Type':'application/json'})
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}),NoRedirect())
    try:
        with opener.open(request, timeout=12) as response:
            info = json.load(response)
    except urllib.error.HTTPError as exc:
        return dict(error='render',code=exc.code)
    if upgrade and (not info['batch'] or info.get('settings_protocol')!=1 or info['paused']):
        return dict(error='not_ready')
    if (not upgrade and (not info['trial'] or info['batch'])) or info['storage']!=storage_id() or info['unknown']:
        return dict(error='not_trial')
    with (root/'bootstrap.lock').open('rb') as lock, tempfile.TemporaryDirectory(dir=root) as tmp:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        if news.resolve().parent.parent!=old or (state/'PAUSE').exists():
            return dict(error='changed')
        queue=json.loads((state/'hourly.json').read_text())
        if (not queue.get('automatic') or any(s.get('state')=='started' for s in queue['slots'])
                or json.loads((state/'automatic.json').read_text()).get('channel')!='@alcocoola'):
            return dict(error='queue')
        work = Path(tmp)/'code'
        shutil.copytree(old,work,ignore=shutil.ignore_patterns('__pycache__'))
        package = work/'news_prototype'
        for name, source in files.items():
            (package/name).write_text(source)
        script = package/'trial.sh'
        text = script.read_text()
        if not upgrade:
            start = text.index('        if [[ -f $root/state/hourly.json ]]; then',text.index('    tick)'))
            end = text.index('        if [[ -f $root/state/automatic.json ]]; then',start)
            text = text[:start]+'        "$py" -m news_prototype.courier "$root"\n'+text[end:]
            script.write_text(text)
        if text.count('-m news_prototype.courier "$root"')!=1 or 'editorial_publish "$root/state" tick' in text:
            return dict(error='sender')
        subprocess.run(['bash','-n',script],check=True)
        subprocess.run([root/'venv/bin/python','-E','-s','-c','from news_prototype import courier, paper_bridge, paper_handoff, editorial_publish, paper_settings; from pathlib import Path; paper_settings.snapshot(Path("../../state"))'],cwd=work,check=True,capture_output=True)
        backup = root/('before-courier.'+sha)
        backup.mkdir(mode=0o700,exist_ok=True)
        for name in ('hourly.json','automatic.json','channel.json'):
            shutil.copy2(state/name,backup/name)
        if (state/'tone.json').exists():
            shutil.copy2(state/'tone.json',backup/'tone.json')
        (backup/'render.json').write_text(json.dumps(info))
        for db in (state/'channel-delivery.db',root/'paper-shadow.db',state/'editorial.db'):
            if not db.is_file() and db.name=='editorial.db':
                continue
            with sqlite3.connect(db.as_uri()+'?mode=ro',uri=True) as src, sqlite3.connect(backup/db.name) as target:
                src.backup(target)
                if target.execute('PRAGMA integrity_check').fetchall()!=[('ok',)]:
                    return dict(error='backup')
        (backup/'news').symlink_to(news.resolve())
        work.rename(dest)
        link = Path(tmp)/'news'
        link.symlink_to(dest/'news_prototype/trial.sh')
        link.replace(news)
    return dict(result='installed',waiting=sum(not s.get('state') for s in queue['slots']))
