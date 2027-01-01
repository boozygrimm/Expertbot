"""Studio tick under bootstrap.lock; no direct public send in this release."""
import hmac
import json
import sqlite3
import time
from pathlib import Path


def courier(root):
    import requests
    from news_prototype import editorial_publish as pub, editorial_env
    from news_prototype.editorial_bridge import write_json
    from news_prototype.paper_bridge import stage
    from news_prototype.paper_handoff import reserve, reconcile
    state = root/'state'
    status = state/'courier.json'
    now = int(time.time())
    if status.exists() and json.loads(status.read_text()).get('next',0)>now:
        return
    def report(result, delay=90, **extra):
        write_json(status, dict(at=now,next=now+delay,result=result,**extra))
    report('checking')
    channel = storage_id()
    key = studio_key(root.parent/'video-prototype/.env', b'Expertbot/paper-delivery/v1')
    env = editorial_env.read(root)
    with requests.Session() as session, sqlite3.connect(state/'channel-delivery.db') as db, sqlite3.connect(root/'paper-shadow.db') as archive:
        session.trust_env = False
        call = pub.telegram(session, env['TELEGRAM_TOKEN'])
        def exchange(data):
            response = session.post('https://expertbot-mgiw.onrender.com/paper-delivery',json=data,
                                    headers={'Authorization':'Bearer '+key},allow_redirects=False,timeout=15)
            if response.status_code!=200:
                report('http_'+str(response.status_code))
                raise ValueError('transport')
            reply = response.json()
            if 'editorial' in data:
                return reply
            if reply['storage']!=channel or abs(reply['now']-time.time())>90:
                raise ValueError('identity')
            return reply
        remote = exchange({})
        if remote.get('settings_protocol')==1:
            from news_prototype import paper_settings
            try:
                def sync():
                    return exchange(dict(editorial=paper_settings.snapshot(state)))['change']
                change = sync()
                if change:
                    paper_settings.apply(state, change)
                    sync()
                write_json(state/'panel-sync.json', dict(at=now,ok=True))
            except Exception as exc:
                # A broken settings exchange must not stop newspaper delivery.
                write_json(state/'panel-sync.json', dict(at=now,ok=False,error=type(exc).__name__))
        if remote['paused'] or remote['unknown'] or not (remote['batch'] or remote['trial']):
            report('stopped')
            return
        if not (state/'hourly.json').exists():
            report('empty')
            return
        queue = json.loads((state/'hourly.json').read_text())
        if not queue.get('automatic') or (state/'PAUSE').exists():
            return
        changed = False
        for item in remote['items']:
            if item['state'] in ('sent', 'withdrawn'):
                reconcile(db,item)
        for slot in queue['slots']:
            if slot.get('state'):
                continue
            event = slot['item']['event']
            row = db.execute('SELECT status FROM posts WHERE event=?',(event,)).fetchone()
            if row==('sent',):
                slot['state']='sent'
                queue['next']=max(queue.get('next',0),slot['due']+slot['delay'])
                changed=True
            elif row == ('withdrawn',):
                slot['state'] = 'withdrawn'
                changed = True
            elif now>=slot['due']+slot['delay']:
                slot['state']='expired'
                changed=True
        if changed:
            write_json(state/'hourly.json',queue)
        pending = [s for s in queue['slots'] if not s.get('state')]
        if not pending:
            report('empty')
            return
        if len(pending)>3 or any(s.get('state')=='started' for s in queue['slots']):
            raise ValueError('slots')
        ready = {i['event'] for i in remote['items'] if i['state']=='ready'}
        if remote['batch'] and ready=={s['item']['event'] for s in pending}:
            report('active',count=len(ready))
            return
        if check(call,channel,int(env['NEWS_OWNER_ID'])):
            raise ValueError('warehouse')
        def upload(item):
            _,rich,files = pub.prepare(item)
            return call('sendRichMessage',dict(chat_id=channel,rich_message=rich,disable_notification='true'),files)
        receipts=[]
        for slot in pending:
            result = stage(archive,slot,1,channel,upload,receipts.append,now=now)
            if result!='confirmed':
                report(result)
                return
        rows = reserve(state,db,archive,receipts,int(time.time()),pub.prepare)
        if (state/'PAUSE').exists():
            return
        reply = exchange(dict(reserved=rows))
        report('active' if reply['batch'] else 'unconfirmed',count=len(rows))


if __name__=='__main__':
    import sys
    try:
        courier(Path(sys.argv[1]))
    except Exception as exc:
        raise SystemExit(type(exc).__name__) from None
