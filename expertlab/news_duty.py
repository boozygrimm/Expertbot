"""Fixed newspaper start, emergency pause and read-only receipts. Run on studio as user."""
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import time
from contextlib import closing

UNIT = 'expertbot-news-hourly'
WINDOW = dict(start=0,evening=1440,spacing=60,jitter=10)
CHANNEL = '@alcocoola'


def load(path):
    return json.loads(path.read_text()) if path.exists() else {}


def command(*args,answer=''):
    return subprocess.run(args,input=answer,capture_output=True,text=True,timeout=35)


def timer():
    result = command('systemctl','--user','is-active',UNIT+'.timer')
    return result.stdout.strip() if result.stdout.strip() in ('active','inactive','failed','activating') else 'unknown'


def art_status(state, slots, cfg, trial):
    """Read only public message numbers and bounded image diagnostics, never images or keys."""
    import re
    from datetime import datetime, timedelta, timezone
    today = datetime.now(timezone.utc).date()
    folder = state.parent/'illustrations/events'
    days = []
    for offset in range(3):
        day = (today-timedelta(days=offset)).isoformat()
        path = folder/day
        attempts = [f for f in path.iterdir() if re.fullmatch('[0-9a-f]{64}', f.name)] if path.is_dir() else []
        days.append(dict(utc=day, attempts=len(attempts), cached=sum((folder/(f.name+'.jpg')).is_file() for f in attempts),
                         pauses=sum(1 for f in folder.glob(day+'-*.pause'))))
    reasons = {'daily_limit','art_error','http_429','http_401','already_attempted','no_available_account',
               'missing_scene','invalid_scene','images_off','no_original','not_configured','duplicate','paused',
               'flagged','forbidden','availability','http_availability','unknown_rejection','disabled_after_error'}
    def reason(value):
        return value if value in reasons else 'unknown'
    channel = trial.get('preview',{}).get('channel',{})
    last = {k:channel[k] for k in ('art','none','original','flux_attempts','art_http','posts') if type(channel.get(k)) is int}
    last['missing'] = [reason(v) for v in list(channel.get('missing_images',{}).values())[:30]]
    queue = []
    if slots:
        with closing(sqlite3.connect((state/'channel-delivery.db').as_uri()+'?mode=ro',uri=True)) as db:
            for slot in slots[-30:]:
                item = slot['item']
                sent = db.execute("SELECT message FROM posts WHERE event=? AND status='sent'", (item['event'],)).fetchone()
                kind = item.get('image')
                queue.append(dict(message=sent[0] if sent and type(sent[0]) is int else None,
                                  image=kind if kind in ('original','art','none') else 'unknown',
                                  attached=bool(item.get('attachments')), reason=reason(item['image_reason']) if 'image_reason' in item else None))
    release = (state.parent/'news').resolve().parent.parent
    dedicated = release.name.startswith('artist.') or (release/'.dedicated-art').exists()
    limit = int((state.parent/'artist-private/limit').read_text()) if dedicated else 9
    return dict(dedicated=dedicated, limit=limit, remaining=max(0, limit-days[0]['attempts']),
                estimated_max_neurons=round(days[0]['attempts']*109.57, 2), days=days, queue=queue, latest=last, mode=cfg.get('images') if cfg.get('images') in ('auto','off','art','original') else None)


def status(state):
    permit = load(state/'automatic.json')
    slots = load(state/'hourly.json').get('slots',[])
    cfg = load(state/'channel.json')
    trial = load(state/'trial.json')
    stats = trial.get('preview', {}).get('stats', {})
    waiting = [s for s in slots if not s.get('state')]
    with closing(sqlite3.connect((state/'channel-delivery.db').as_uri()+'?mode=ro',uri=True)) as db:
        sent,last = db.execute("SELECT count(*),max(message) FROM posts WHERE status='sent'").fetchone()
        unknown = db.execute("SELECT count(*) FROM posts WHERE status='unknown'").fetchone()[0]
    try:
        art = art_status(state, slots, cfg, trial)
    except (OSError, sqlite3.Error, ValueError, TypeError, AttributeError, KeyError):
        art = {'unavailable': True}
    return dict(art=art, reader={key: stats.get(key, 0) for key in ('meeting_ok', 'meeting_off', 'meeting_fallback', 'reader_cache_error')},
                repeated=trial.get('skipped', {}).get('already_covered', 0),
                release=(state.parent/'news').resolve().parent.parent.name, panel_sync=load(state/'panel-sync.json'),courier=load(state/'courier.json'),timer=timer(),automatic=permit.get('channel')==CHANNEL,paused=(state/'PAUSE').exists(),
                settings={k:cfg.get(k) for k in WINDOW},result=permit.get('result'),retry=permit.get('retry'),
                waiting=len(waiting),due=waiting[0]['due'] if waiting else None,now=int(time.time()),
                started=sum(s.get('state')=='started' for s in slots),sent=sent,last=last,unknown=unknown,
                queue_sent=sum(s.get('state')=='sent' for s in slots),trial=trial.get('result'),
                error=trial.get('error'),stage=trial.get('stage'),panel_keys=all((state/key).is_file() for key in ('transport.key','tone.key')),
                service=command('systemctl','--user','is-active',UNIT+'.service').stdout.strip()[:20])


def duty(root,action,expected):
    os.umask(0o077)
    runtime = f"/run/user/{os.getuid()}"
    os.environ.update(XDG_RUNTIME_DIR=runtime, DBUS_SESSION_BUS_ADDRESS="unix:path="+runtime+"/bus")
    state = root/'state'
    news = root/'news'
    if action=='mandarin':
        return mandarin(state)
    if action=='recent':
        return recent(state)
    if action=='pause':
        (state/'PAUSE').touch(mode=0o600,exist_ok=True)
    before = status(state)
    if action!='start-alcocoola':
        return before
    if before['automatic'] or before['paused'] or before['unknown'] or before['started'] or (state/'hourly.json').exists() or (state/'automatic.json').exists():
        return dict(before,blocked='not_idle')
    if not news.is_symlink() or not news.resolve().is_relative_to(root) or fingerprint(news.resolve().parent.parent)!=expected:
        return dict(before,blocked='release')
    if before['timer'] not in ('inactive','active'):
        return dict(before,blocked='timer_unavailable')
    for op,args in [('channel-check',()),('channel',(json.dumps(WINDOW),))]:
        if command(news,op,*args).returncode:
            return dict(before,blocked=op)
    if before['timer']!='active' and command(news,'timer-on').returncode:
        return dict(status(state),blocked='timer-on')
    if timer()!='active' or any(load(state/'channel.json').get(k)!=v for k,v in WINDOW.items()):
        return dict(status(state),blocked='preflight')
    if command(news,'auto-on',answer=CHANNEL+'\n').returncode:
        return dict(status(state),blocked='auto-on')
    return status(state)


def recent(state):
    """Read-only candidates, never attachments, draft slots or source credentials."""
    items = {slot['item']['event']:slot['item'] for slot in load(state/'hourly.json').get('slots',[])
             if slot.get('state')=='sent'}
    rows = []
    with closing(sqlite3.connect((state/'channel-delivery.db').as_uri()+'?mode=ro',uri=True)) as db:
        for event, number, title in db.execute('''SELECT event,message,headline FROM posts JOIN headlines USING(event)
                WHERE status='sent' AND typeof(message)='integer' AND message>0 ORDER BY message DESC LIMIT 12'''):
            row = dict(message=number, headline=title[:160])
            blocks = items.get(event,{}).get('rich_message',{}).get('blocks',[])
            if blocks and blocks[0].get('text')==title:
                row['excerpt'] = ' '.join(b['text'] for b in blocks[1:] if b.get('type')=='paragraph'
                                          and isinstance(b.get('text'),str))[:480]
            rows.append(row)
    return rows


def mandarin(state):
    """Read only the known illustration case. Never return source URLs or attachments."""
    import hashlib
    import re
    title = 'Японский дзен на кончиках пальцев - симулятор чистки мандаринов'
    def matches(row):
        return row.get('headline','').strip().replace('—','-').replace('–','-') == title

    def scene(row):
        value = row.get('scene','')
        return value if re.fullmatch(r"[A-Za-z0-9 ,.!?'()\";:\n-]{1,600}",value or '') else None

    report = dict(cache=[], snapshots=[], images=[])
    for row in load(state/'review-cache.json').values():
        if matches(row):
            report['cache'].append(scene(row))
    for prefix in ('','previous-'):
        for row in load(state/(prefix+'evidence.json')).values():
            if matches(row):
                pages = load(state/(prefix+'sources.json'))
                kinds = []
                for ref in row.get('sources',{}):
                    media = pages.get(ref,{}).get('media') or {}
                    kind = media.get('kind')
                    kinds.append(kind if kind in ('photo','video_thumbnail','article_image') else 'none')
                report['snapshots'].append(dict(previous=bool(prefix),scene=scene(row),media=kinds[:10]))
    for slot in load(state/'hourly.json').get('slots',[]):
        item = slot['item']
        blocks = item.get('rich_message',{}).get('blocks',[])
        if blocks and matches(dict(headline=blocks[0].get('text',''))):
            digest = hashlib.sha256(item['event'].encode()).hexdigest()
            report['images'].append(dict(art=item.get('image')=='art',cameo=int(digest[:8],16)%10==3,
                                         sent=slot.get('state')=='sent'))
    return report
