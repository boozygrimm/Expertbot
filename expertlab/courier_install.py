"""Install an isolated copy of the running edition; switch under its lock."""
import fcntl
import hashlib
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import tempfile
import time
import urllib.request


def updated_worker(source, expected):
    # Avoid transporting the entire worker for a single changed call. Never
    # install a patch unless the resulting bytes match the trusted checkout.
    patched = source.replace(b'planner, editorial_preview.RULES, lambda',
                             b'planner, editorial_preview.editorial_rules(now), lambda', 1)
    if hashlib.sha256(patched).hexdigest() != expected:
        raise ValueError('worker revision mismatch')
    return patched


def activate(root, files, sha, worker_hash):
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
    editorial = old.name == 'courier.45cdceed012370891c1f915a43a125d494e49352'
    if old.parent!=root or not editorial:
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
    if not info.get('paused') or info.get('trial'):
        return dict(error='pause_required')
    if not info['batch'] or info.get('settings_protocol')!=1:
        return dict(error='not_ready')
    if info['storage']!=storage_id() or info['unknown']:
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
        worker = package/'editorial_worker.py'
        try:
            worker.write_bytes(updated_worker(worker.read_bytes(), worker_hash))
        except ValueError:
            return dict(error='worker_revision')
        for name, source in files.items():
            (package/name).write_text(source)
        script = package/'trial.sh'
        text = script.read_text()
        if text.count('-m news_prototype.courier "$root"')!=1 or 'editorial_publish "$root/state" tick' in text:
            return dict(error='sender')
        subprocess.run(['bash','-n',script],check=True)
        subprocess.run([root/'venv/bin/python','-E','-s','-c','from news_prototype import courier, paper_bridge, paper_handoff, editorial_publish, paper_settings; from pathlib import Path; paper_settings.snapshot(Path("../../state"))'],cwd=work,check=True,capture_output=True)
        subprocess.run([root/'venv/bin/python','-E','-s','-c',
            'from datetime import datetime,timezone; from news_prototype import editorial_worker, editorial_preview as p; '
            'assert "2027-01-01" in p.editorial_rules(datetime(2026,12,31,18,tzinfo=timezone.utc)); '
            'assert "статус каждого продукта" in p.REVIEW'],cwd=work,check=True,capture_output=True)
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
    return dict(result='installed', waiting=sum(not s.get('state') for s in queue['slots']),
                paused=info['paused'], stock=[dict(message=i['message'], due=i['due'], expires=i['expires'])
                    for i in info['items'] if i['state']=='ready'])
