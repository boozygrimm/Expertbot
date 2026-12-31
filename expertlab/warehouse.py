"""Single private round trip of an archived newspaper item. No public destination."""
import json
import sqlite3
from pathlib import Path


def storage_id():
    config = Path('/data/video-prototype/.env')
    if config.resolve()!=config:
        raise ValueError('path')
    with config.open() as stream:
        ids = [line.split('=',1)[1].strip().strip('"\'') for line in stream
               if line.startswith('STORAGE_CHANNEL_ID=')]
    value, = ids
    return int(value)


def check(call,channel,uid):
    if channel>=0 or uid<=0:
        return 'ids'
    chat = call('getChat',dict(chat_id=channel))
    if (chat['id']!=channel or chat['type']!='channel' or chat.get('username') or chat.get('active_usernames')
            or ' '.join(chat.get('title','').casefold().split())!='круги бендера'):
        return 'storage_identity'
    if chat.get('has_protected_content'):
        return 'protected'
    bot = call('getMe',{})
    member = call('getChatMember',dict(chat_id=channel,user_id=bot['id']))
    if member.get('status')!='administrator' or not member.get('can_post_messages'):
        return 'permission'
    owner = call('getChat',dict(chat_id=uid))
    if owner.get('id')!=uid or owner.get('type')!='private':
        return 'recipient'
    return None


def roundtrip(db,call,channel,uid,digest,rich,files):
    issue = check(call,channel,uid)
    if issue:
        return dict(error=issue)
    db.execute('CREATE TABLE IF NOT EXISTS probe (digest TEXT PRIMARY KEY, channel INTEGER, owner INTEGER, stored INTEGER, copying INTEGER, copied INTEGER)')
    with db:
        new = db.execute('INSERT OR IGNORE INTO probe VALUES(?,?,?,NULL,0,NULL)',(digest,channel,uid)).rowcount
    row = db.execute('SELECT stored,copying,copied FROM probe WHERE digest=? AND channel=? AND owner=?',
                     (digest,channel,uid)).fetchone()
    if not row:
        return dict(error='changed')
    stored,copying,copied = row
    if new:
        msg = call('sendRichMessage',dict(chat_id=channel,rich_message=rich,disable_notification='true'),files)
        stored = msg.get('message_id')
        if msg['chat']['id']!=channel or type(stored)!=int or stored<=0:
            return dict(error='storage_receipt')
        with db:
            db.execute('UPDATE probe SET stored=? WHERE digest=?',(stored,digest))
    if not stored:
        return dict(error='storage_unknown')
    if not copied:
        with db:
            claimed = db.execute('UPDATE probe SET copying=1 WHERE digest=? AND copying=0',(digest,)).rowcount
        if not claimed:
            return dict(error='copy_unknown',stored=stored)
        msg = call('copyMessage',dict(chat_id=uid,from_chat_id=channel,message_id=stored,disable_notification='true'))
        copied = msg.get('message_id')
        if type(copied)!=int or copied<=0:
            return dict(error='copy_receipt',stored=stored)
        with db:
            db.execute('UPDATE probe SET copied=? WHERE digest=?',(copied,digest))
    return dict(stored=stored,copied=copied,private=True)


def warehouse(root,plan,digest):
    import requests
    from news_prototype import editorial_publish as pub,editorial_env
    if plan.get('dry_run') is not True:
        return dict(error='plan')
    settings = editorial_env.read(root)
    uid = int(settings['NEWS_OWNER_ID'])
    channel = storage_id()
    item = next(i for i in plan['items'] if i.get('attachments') and i['rich_message']['blocks'][-1].get('labels'))
    title,rich,files = pub.prepare(item)
    if not files:
        return dict(error='image')
    with requests.Session() as session,sqlite3.connect(root/'warehouse-probe.db') as db:
        session.trust_env = False
        call = pub.telegram(session,settings['TELEGRAM_TOKEN'])
        result = roundtrip(db,call,channel,uid,digest,rich,files)
        return dict(result,title=title,labels=item['rich_message']['blocks'][-1]['labels'])
