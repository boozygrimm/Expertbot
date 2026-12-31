"""Finite Mongo rehearsal. No Telegram client, destination or production queue."""
import logging
import os
import time

KEY = 'paper-shadow-v1'


async def mutate(collection, change):
    # Ready slots and version tombstones share one revision, including across restarts.
    for _ in range(32):
        doc = await collection.find_one({'_id': KEY})
        if not doc:
            await collection.update_one({'_id': KEY}, {'$setOnInsert': dict(rev=0, items=[])}, upsert=True)
            continue
        result = change(doc)
        if not result:
            return False
        revision = doc['rev']
        doc['rev'] += 1
        saved = await collection.replace_one({'_id': KEY, 'rev': revision}, doc)
        if saved.matched_count:
            return result
    raise RuntimeError('shadow contention')


async def control(collection, action):
    if action not in ('studio', 'trial', 'wake', 'quiet', 'stop', 'resume'):
        raise ValueError('unsupported mode')
    def update(doc):
        if doc.get('batch'):
            if action not in ('stop','resume'):
                return False
            doc['paused'] = action=='stop'
            return True
        if action in ('stop','resume'):
            return False
        if action in ('studio', 'trial'):
            doc.update(trial=action=='trial', wake=False)
        elif doc.get('trial') is True:
            doc['wake'] = action=='wake'
        else:
            return False
        return True
    return await mutate(collection, update)


async def revise(collection, event, version, *, now, channel=None, message=None,
                 due=None, expires=None, file_id=None, topic=None, score=None):
    """Omitting the entire reference withdraws an existing ready version."""
    if not isinstance(event, str) or not event.strip() or len(event)>256 or type(version)!=int or version<1:
        raise ValueError('event/version')
    if topic is not None and (not isinstance(topic, str) or not 1<=len(topic)<=64):
        raise ValueError('topic')
    if score is not None and (type(score) not in (int, float) or not 0<=score<=10):
        raise ValueError('score')
    withdraw = all(x is None for x in (channel, message, due, expires, file_id))
    if not withdraw and (any(type(x)!=int for x in (channel, message, due, expires))
                         or channel>=0 or message<=0 or expires<=max(now, due)
                         or file_id is not None and (not isinstance(file_id, str) or len(file_id)>1024)):
        raise ValueError('warehouse reference/window')

    def update(doc):
        if doc.get('trial') is not True:
            return False
        items = doc['items']
        old = next((i for i in items if i['event']==event), None)
        if old and old['version']==version:
            # Lost HTTP acknowledgement: confirm the exact same revision only.
            if withdraw:
                return old['state']=='withdrawn'
            return old['state']!='withdrawn' and all(old.get(k)==v for k,v in dict(
                channel=channel, message=message, due=due, expires=expires,
                file_id=file_id, topic=topic, score=score).items())
        if old:
            if old['state']!='ready' or version!=old['version']+1:
                return False
            if withdraw:
                old.update(state='withdrawn', version=version, at=now)
                return True
        elif withdraw or version!=1 or len(items)>=512:
            return False
        if any(i['channel']==channel and i['message']==message for i in items):
            return False
        if not old and sum(i['state']=='ready' for i in items)>=3:
            return False
        if not old:
            old = dict(event=event)
            items.append(old)
        old.update(version=version, channel=channel, message=message, due=due,
                   expires=expires, file_id=file_id, topic=topic, score=score, state='ready', at=now)
        doc['wake_attempts'] = 0
        return True
    return await mutate(collection, update)


def next_slot(item, now):
    # The courier sets expires = due + the chosen delay. Keep the 50 min
    # recovery guard unless the editor deliberately scheduled a shorter gap.
    return now + max(1800, min(3000, item['expires'] - item['due']))


async def tick(collection, now, wake=None):
    def advance(doc):
        if doc.get('trial') is not True or not doc['items']:
            return False
        ready = []
        expired = False
        for item in doc['items']:
            if item['state']!='ready':
                continue
            if item['expires']<=now:
                item.update(state='expired', at=now)
                expired = True
            else:
                ready.append(item)
        decision = {}
        if ready and now>=doc.get('next_slot', 0):
            first = min(ready, key=lambda i: i['due'])
            if first['due']<=now:
                first.update(state='would_send', at=now)
                decision['event'] = first['event']
                ready.remove(first)
                doc['next_slot'] = next_slot(first, now)
        if len(ready)<2 and now>=doc.get('retry', 0) and doc.get('wake_attempts', 0)<2:
            doc['wake_attempts'] = doc.get('wake_attempts', 0)+1
            doc['retry'] = now + 135*60
            doc['probe'] = 'pending' if wake and doc.get('wake') else 'simulated'
            decision['wake'] = doc['probe']=='pending'
            decision['refill'] = 3-len(ready)
        return decision or expired

    result = await mutate(collection, advance)
    if wake and isinstance(result, dict) and result.get('wake'):
        try:
            await wake(timeout=55)
            status = 'reachable'
        except Exception:
            status = 'unconfirmed'
        await collection.update_one({'_id': KEY, 'retry': now+135*60, 'probe': 'pending'},
                                    {'$set': {'probe': status}, '$inc': {'rev': 1}})
    return result


async def scheduled():
    from database import db
    wake = None
    settings = await db.db.paper_shadow.find_one({'_id':KEY}, {'trial':1, 'batch':1, 'wake':1})
    if settings and settings.get('batch'):
        from bot_instance import bot
        from news_prototype.paper_dispatch import dispatch, replenish
        now = int(time.time())
        result = await dispatch(db.db.paper_shadow, now, bot.copy_message)
        if os.getenv('BENDER_WORKER_URL') and os.getenv('BENDER_WORKER_KEY'):
            from news_prototype.news_worker_client import NewsWorkerClient
            client = NewsWorkerClient(os.environ['BENDER_WORKER_URL'], os.environ['BENDER_WORKER_KEY'])
            await replenish(db.db.paper_shadow, now, client.capabilities)
        return result
    if not settings or not settings.get('trial'):
        return
    if settings.get('wake') and os.getenv('BENDER_WORKER_URL') and os.getenv('BENDER_WORKER_KEY'):
        from news_prototype.news_worker_client import NewsWorkerClient
        wake = NewsWorkerClient(os.environ['BENDER_WORKER_URL'], os.environ['BENDER_WORKER_KEY']).capabilities
    result = await tick(db.db.paper_shadow, int(time.time()), wake)
    if result:
        logging.info('Газета: изменилось состояние теневой очереди')
