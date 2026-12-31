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
        raw = os.getenv('STORAGE_CHANNEL_ID', '').strip()
        channel = int(raw) if raw else None
        if channel is None or channel<0:
            return receipt_key(os.getenv('BENDER_WORKER_KEY', '')), channel
    except ValueError:
        return None


async def bind_storage(collection, candidate, get_chat):
    from news_prototype.paper_shadow import KEY, mutate
    if type(candidate)!=int or not -(2**52)<candidate<0:
        raise ValueError('channel')
    doc = await collection.find_one({'_id':KEY}, {'storage':1}) or {}
    if doc.get('storage') not in (None, candidate):
        raise ValueError('storage changed')
    chat = await get_chat(candidate)
    if (chat.id!=candidate or chat.type!='channel' or chat.username or chat.active_usernames
            or chat.has_protected_content or ' '.join((chat.title or '').casefold().split())!='круги бендера'):
        raise ValueError('storage identity')
    if doc.get('storage')==candidate:
        return candidate

    def pin(current):
        if current.get('storage') not in (None, candidate) or any(
                item['channel']!=candidate for item in current['items']):
            return False
        current['storage'] = candidate
        return True
    if not await mutate(collection, pin):
        raise ValueError('storage mismatch')
    return candidate


def receiver(collection, key, channel, get_chat=None):
    from aiohttp import web
    if len(key)<32 or not key.isascii() or (channel is not None and channel>=0):
        raise ValueError('shadow configuration')

    async def receive(request):
        from news_prototype.paper_shadow import revise, KEY
        if not hmac.compare_digest(request.headers.get('Authorization','').encode(), ('Bearer '+key).encode()):
            raise web.HTTPUnauthorized()
        if not request.content_length or request.content_length>4096 or request.headers.get('Content-Encoding'):
            raise web.HTTPBadRequest()
        try:
            data = await request.json()
            bound = channel
            if isinstance(data, dict) and set(data)=={'probe'}:
                if bound is not None and data['probe']!=bound:
                    raise ValueError
                bound = await bind_storage(collection, data['probe'], get_chat)
                data = {}
            if bound is None:
                config = await collection.find_one({'_id':KEY}, {'storage':1}) or {}
                bound = config.get('storage')
                if bound is None:
                    raise web.HTTPConflict()
            if data=={}:
                doc = await collection.find_one({'_id':KEY}, {'trial':1}) or {}
                return web.json_response({'trial':doc.get('trial') is True, 'channel':bound})
            if not isinstance(data, dict) or set(data) not in (
                    {'event','version'}, {'event','version','channel','message','due','expires','topic','score'}):
                raise ValueError
            if 'message' in data:
                if data['channel']!=bound or data['message'] is None:
                    raise ValueError
                data['channel'] = int(bound)  # Mongo returns BSON Int64 for Telegram channel IDs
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
    new = False
    if upload is not None:
        with db:
            new = db.execute('INSERT OR IGNORE INTO staged VALUES(?,?,?,NULL)', (*args,digest)).rowcount
    record = db.execute('SELECT digest,message FROM staged WHERE event=? AND version=?',args).fetchone()
    if not record:
        return 'missing'
    saved, message = record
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
