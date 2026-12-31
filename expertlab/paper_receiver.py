"""Studio-side fixed destination. Never replace the local newspaper or its queue."""
import base64
import contextlib
import fcntl
import hashlib
import io
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import zlib

ROOT = Path('/data/expertbot-news-trial')


def receiver(action, digest, offset, chunk):
    os.umask(0o077)
    path = ROOT/('lab-'+digest+'.b64')
    if action in ('size','append'):
        with os.fdopen(os.open(path,os.O_WRONLY|os.O_APPEND|os.O_CREAT|os.O_NOFOLLOW,0o600),'ab') as f:
            fcntl.flock(f,fcntl.LOCK_EX)
            if action=='append' and f.tell()==offset and offset<8000000:
                f.write(chunk.encode())
                f.flush()
            return dict(offset=f.tell())
    raw = zlib.decompress(base64.b64decode(path.read_bytes(),validate=True))
    if hashlib.sha256(raw).hexdigest()!=digest:
        return dict(error='digest')
    plan = json.loads(raw)
    items = [item for item in plan['items'] if 'index' not in item]
    from news_prototype import editorial_publish as pub, editorial_env
    import requests
    if pub.CHANNEL!='@alcocoola' or plan['dry_run'] is not True or not 1<=len(items)<=20:
        raise ValueError('plan')
    state = ROOT/'state'
    with (ROOT/'bootstrap.lock').open('a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        if any((state/name).exists() for name in ('PAUSE','hourly.json','automatic.json')):
            return dict(error='queue_or_pause')
        token = editorial_env.read(ROOT).get('TELEGRAM_TOKEN')
        if not token:
            return dict(error='missing_token')
        with requests.Session() as session, sqlite3.connect(state/'channel-delivery.db') as db:
            session.trust_env = False
            call = pub.telegram(session,token)
            cid = pub.bind(db,call)
            def receipts():
                return [db.execute('SELECT status,message FROM posts WHERE event=?',(i['event'],)).fetchone() for i in items]
            if action=='send' and not any(receipts()):
                pub.publish(state,db,call,cid,lambda n:n==len(items),plan=plan)
            return dict(receipts=receipts(),photos=sum(bool(pub.prepare(i)[2]) for i in items))


def entry(action,digest,offset,chunk):
    try:
        if action in ('stage','send','status'):
            release = (ROOT/'news').resolve().parent.parent
            script = 'import sys;sys.path.insert(0,'+repr(str(release))+')\n'+SOURCE
            result = subprocess.run([ROOT/'venv/bin/python','-I','-c',script+f'\nexecute({action!r},{digest!r},0,"")'],capture_output=True)
            print(json.dumps(json.loads(result.stdout)))
        else:
            execute(action,digest,offset,chunk)
    except Exception as exc:
        print(json.dumps(dict(error=type(exc).__name__)))


def execute(*args):
    try:
        with contextlib.redirect_stdout(io.StringIO()):
            result = receiver(*args)
    except Exception as exc:
        result = dict(error=type(exc).__name__)
    print(json.dumps(result))
