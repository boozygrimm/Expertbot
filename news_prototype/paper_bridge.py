"""Shadow-only receipt exchange. Never accept a destination or article body."""
import hashlib
import hmac
import json
import os
import time


def receipt_key(worker_key):
    if len(worker_key)<24:
        raise ValueError('worker key')
    return hmac.digest(worker_key.encode(), b'Expertbot/paper-shadow/receipt/v1', 'sha256').hex()


def configuration():
    try:
        channel = int(os.getenv('STORAGE_CHANNEL_ID', ''))
        if channel<0:
            return receipt_key(os.getenv('BENDER_WORKER_KEY', '')), channel
    except ValueError:
        return None


def receiver(collection, key, channel):
    from aiohttp import web
    if len(key)<32 or not key.isascii() or channel>=0:
        raise ValueError('shadow configuration')

    async def receive(request):
        from news_prototype.paper_shadow import revise, KEY
        if not hmac.compare_digest(request.headers.get('Authorization','').encode(), ('Bearer '+key).encode()):
            raise web.HTTPUnauthorized()
        if not request.content_length or request.content_length>4096 or request.headers.get('Content-Encoding'):
            raise web.HTTPBadRequest()
        try:
            data = await request.json()
            if data=={}:
                doc = await collection.find_one({'_id':KEY}, {'trial':1}) or {}
                return web.json_response({'trial':doc.get('trial') is True, 'channel':channel})
            if not isinstance(data, dict) or set(data) not in (
                    {'event','version'}, {'event','version','channel','message','due','expires','topic','score'}):
                raise ValueError
            if 'message' in data:
                if data['channel']!=channel or data['message'] is None:
                    raise ValueError
                data['channel'] = channel
            accepted = await revise(collection, now=int(time.time()), **data)
        except (ValueError, TypeError, OverflowError):
            raise web.HTTPBadRequest() from None
        if not accepted:
            raise web.HTTPConflict()
        return web.json_response(dict(event=data['event'], version=data['version']))
    return receive


def stage(db, slot, version, channel, upload, notify, *, now, minimum=None):
    """One ready automatic slot. Reserve before Telegram; replay only the receipt."""
    item = slot['item']
    score = item.get('selection_score')
    if (slot.get('state') or item.get('draft') is not False or 'index' in item
            or channel>=0 or type(version)!=int or version<1):
        return 'ineligible'
    if minimum is not None and (type(score) not in (int,float) or not 0<=minimum<=score<=10):
        return 'filtered'
    due = int(slot['due'])
    data = dict(event=item['event'], version=version, due=due, expires=due+slot['delay'],
                topic=item['topic'], score=score)
    if now>=data['expires']:
        return 'expired'
    digest = hashlib.sha256(json.dumps([channel,data,item], sort_keys=True).encode()).hexdigest()
    db.execute('''CREATE TABLE IF NOT EXISTS staged(event TEXT, version INTEGER, digest TEXT,
                  message INTEGER, PRIMARY KEY(event,version))''')
    args = (data['event'],version)
    with db:
        new = db.execute('INSERT OR IGNORE INTO staged VALUES(?,?,?,NULL)', (*args,digest)).rowcount
    saved, message = db.execute('SELECT digest,message FROM staged WHERE event=? AND version=?',args).fetchone()
    if saved!=digest:
        return 'conflict'
    if new:
        response = upload(item)
        message = response.get('message_id')
        if response['chat']['id']!=channel or type(message)!=int or message<=0:
            return 'unknown'
        with db:
            db.execute('UPDATE staged SET message=? WHERE event=? AND version=?',(message,*args))
    if not message:
        return 'unknown'
    notify(dict(data, channel=channel, message=message))
    return 'confirmed'
