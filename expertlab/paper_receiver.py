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


def preview_article(pub, item):
    # Older studio releases understand footer URLs but always print «Источник».
    title,rich,files = pub.prepare(item)
    blocks = item.get('rich_message',{}).get('blocks',[])
    labels = blocks[-1].get('labels') if blocks else None
    if labels is not None:
        message = json.loads(rich)
        if not isinstance(labels,list) or not 1<=len(labels)<=2:
            raise ValueError('labels')
        for block,label in zip(message['blocks'][-len(labels)-1:-1],labels,strict=True):
            if block['text']['type']!='url' or not isinstance(label,str) or not label.isprintable() or not 1<=len(label)<=253:
                raise ValueError('label')
            block['text']['text'] = label
        rich = json.dumps(message,ensure_ascii=False)
    return title,rich,files


def personal(plan, digest):
    import requests
    import time
    from news_prototype import editorial_publish as pub, editorial_env
    texts = plan.get('experiment')
    if texts is None:
        if plan.get('dry_run') is not True:
            raise ValueError('not preview')
        articles = [preview_article(pub,i) for i in plan['items'] if 'index' not in i]
        if not 1<=len(articles)<=20:
            raise ValueError('article count')
        texts = [a[0] for a in articles]
    elif len(texts)!=14 or not all(t.startswith('Проба ') and len(t.encode('utf-16-le'))<=8192 for t in texts):
        raise ValueError('experiment')
    settings = editorial_env.read(ROOT)
    uid = int(settings.get('NEWS_OWNER_ID','0'))
    if uid<=0:
        return dict(error='no_owner')
    with requests.Session() as session, sqlite3.connect(ROOT/'lab-private.db') as db:
        session.trust_env = False
        call = pub.telegram(session,settings['TELEGRAM_TOKEN'])
        chat = call('getChat',dict(chat_id=uid))
        if chat['type']!='private' or chat['id']!=uid:
            raise ValueError('recipient')
        db.execute('CREATE TABLE IF NOT EXISTS deliveries (digest TEXT, n INTEGER, mid INTEGER, PRIMARY KEY(digest,n))')
        ids = []
        for n,text in enumerate(texts):
            with db:
                new = db.execute('INSERT OR IGNORE INTO deliveries VALUES (?,?,NULL)',(digest,n)).rowcount
            if not new:
                mid, = db.execute('SELECT mid FROM deliveries WHERE digest=? AND n=?',(digest,n)).fetchone()
                if not mid:
                    return dict(error='unknown',sent=len(ids))
            else:
                if n:
                    time.sleep(1.1)
                if 'experiment' in plan:
                    msg = call('sendMessage',dict(chat_id=uid,text=text,disable_notification='true',disable_web_page_preview='true'))
                else:
                    _,rich,files = articles[n]
                    msg = call('sendRichMessage',dict(chat_id=uid,rich_message=rich,disable_notification='true'),files)
                if msg['chat']['id']!=uid:
                    raise ValueError('receipt')
                mid = msg['message_id']
                with db:
                    db.execute('UPDATE deliveries SET mid=? WHERE digest=? AND n=?',(mid,digest,n))
            ids.append(mid)
        return dict(sent=len(ids),private=True)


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
    if action=="warehouse":
        return warehouse(ROOT,plan,digest)
    if action in ('private','preview'):
        if (action=='private') != ('experiment' in plan):
            raise ValueError('wrong format')
        return personal(plan,digest)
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
        if action in ('stage','send','status','private','preview','warehouse'):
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
