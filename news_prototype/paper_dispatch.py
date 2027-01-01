"""Explicit batch handoff. No public destination is taken from a receipt."""
from news_prototype.paper_shadow import mutate, next_slot


def manifest(items):
    return sorted((i['event'], i['version'], i['channel'], i['message'], i['due'], i['expires'])
                  for i in items if i['state']=='ready')


async def take_over(collection, reserved, now):
    """Caller must first fence studio sends and reserve the batch in its ledger."""
    def transfer(doc):
        if not doc.get('trial') or doc.get('batch') or not 1<=len(reserved)<=3:
            return False
        if manifest(doc['items'])!=sorted(reserved):
            return False
        if any(row[2]!=doc.get('storage') or row[4]<=now for row in reserved):
            return False
        doc.update(trial=False, batch=True, wake=False)
        return True
    return await mutate(collection, transfer)


async def dispatch(collection, now, copy):
    def claim(doc):
        if not doc.get('batch') or doc.get('trial') or doc.get('paused'):
            return False
        if now<doc.get('next_slot', 0) or any(i['state']=='unknown' for i in doc['items']):
            return False
        ready = [i for i in doc['items'] if i['state']=='ready']
        if not ready:
            return False
        item = min(ready, key=lambda i:i['due'])
        if item['due']>now or item['channel']!=doc.get('storage'):
            return False
        if item['expires']<=now:
            item.update(state='expired', at=now)
            return 'expired'
        item.update(state='unknown', at=now)
        doc['next_slot'] = next_slot(item, now)
        return item

    item = await mutate(collection, claim)
    if not isinstance(item, dict):
        return item
    try:
        receipt = await copy(chat_id='@alcocoola', from_chat_id=item['channel'],
                             message_id=item['message'], disable_notification=True)
    except Exception:
        return 'unknown'
    message = getattr(receipt, 'message_id', None)
    if type(message)!=int or message<=0:
        return 'unknown'

    def settle(doc):
        for current in doc['items']:
            if current==item:
                current.update(state='sent', receipt=message)
                return 'sent'
        return False
    return await mutate(collection, settle) or 'unknown'


async def accept(collection, rows, now):
    """Idempotent transfer of studio-reserved slots, never a destination."""
    if not isinstance(rows, list) or not 1<=len(rows)<=3:
        return False
    for r in rows:
        if (not isinstance(r,list) or len(r)!=6 or not isinstance(r[0],str) or not 1<=len(r[0])<=256
                or any(type(v)!=int for v in r[1:]) or r[1]!=1 or r[3]<=0 or not r[4]<r[5]<=r[4]+86400):
            return False
    if len({r[0] for r in rows})!=len(rows) or len({r[3] for r in rows})!=len(rows):
        return False

    def apply(doc):
        if not (doc.get('trial') or doc.get('batch')) or doc.get('paused'):
            return False
        if any(i['state']=='unknown' for i in doc['items']):
            return False
        for event,version,channel,message,due,expires in rows:
            if channel!=doc.get('storage'):
                return False
            fields = dict(event=event,version=version,channel=channel,message=message,due=due,expires=expires)
            old = next((i for i in doc['items'] if i['event']==event),None)
            if old:
                if any(old[k]!=v for k,v in fields.items()) or old['state'] not in ('ready','sent','would_send'):
                    return False
                if old['state']=='would_send' and not doc.get('batch'):
                    old['state']='ready'
            elif expires>now and not any(i['message']==message for i in doc['items']):
                doc['items'].append(dict(fields,state='ready',at=now))
            else:
                return False
        ready = manifest(doc['items'])
        if len(ready)>3 or any(list(row) not in rows for row in ready):
            return False
        if not doc.get('batch'):
            doc['next_slot']=0
        doc.update(batch=True,trial=False)
        return True
    return await mutate(collection, apply)


def endpoint(collection, worker_key):
    import hmac
    import time
    from aiohttp import web
    from news_prototype.paper_shadow import KEY
    key = hmac.digest(worker_key.encode(), b'Expertbot/paper-delivery/v1', 'sha256').hex()

    async def handle(request):
        if not hmac.compare_digest(request.headers.get('Authorization','').encode(), ('Bearer '+key).encode()):
            raise web.HTTPUnauthorized()
        if not request.content_length or request.content_length>4096 or request.headers.get('Content-Encoding'):
            raise web.HTTPBadRequest()
        data = await request.json()
        now = int(time.time())
        if isinstance(data,dict) and set(data)=={'editorial'}:
            from news_prototype.paper_settings import observe
            try:
                change = await observe(collection, data['editorial'], now)
            except (KeyError, TypeError, ValueError):
                raise web.HTTPBadRequest() from None
            return web.json_response(dict(change=change))
        if data!={}:
            if not isinstance(data,dict) or set(data)!={'reserved'} or not await accept(collection,data['reserved'],now):
                raise web.HTTPConflict()
        doc = await collection.find_one({'_id':KEY}) or {}
        items = doc.get('items',[])
        return web.json_response(dict(settings_protocol=1,storage=doc.get('storage'), batch=bool(doc.get('batch')),
            trial=bool(doc.get('trial')), paused=bool(doc.get('paused')), now=now,
            unknown=any(i['state']=='unknown' for i in items),
            items=[i for i in items if i['state'] in ('ready','sent','expired','unknown','withdrawn')][-12:]))
    return handle


async def replenish(collection, now, wake):
    # The studio timer runs the actual production cycle after HTTPS wake.
    def claim(doc):
        if not doc.get('batch') or doc.get('paused') or now<doc.get('wake_after',0):
            return False
        if any(i['state']=='unknown' for i in doc['items']):
            return False
        ready = [i['due'] for i in doc['items'] if i['state']=='ready']
        if len(ready)>=3 or ready and max(ready)-now>135*60:
            return False
        doc.update(wake_after=now+3600,probe='pending')
        return True
    if await mutate(collection, claim):
        try:
            await wake(timeout=55)
            result = 'reachable'
        except Exception:
            result = 'unconfirmed'
        from news_prototype.paper_shadow import KEY
        await collection.update_one({'_id':KEY,'wake_after':now+3600},
                                    {'$set':{'probe':result},'$inc':{'rev':1}})


async def withdraw(collection, channel, message, now):
    """Owner veto. The same revision lock arbitrates dispatch and withdrawal."""
    def apply(doc):
        if not doc.get('batch') or doc.get('trial') or channel != doc.get('storage'):
            return False
        for item in doc['items']:
            if (item['channel'], item['message']) == (channel, message) and item['state'] == 'ready':
                item.update(state='withdrawn', at=now)
                return True
        return False
    return await mutate(collection, apply)
