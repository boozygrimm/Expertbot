"""Explicit batch handoff. No public destination is taken from a receipt."""
from news_prototype.paper_shadow import mutate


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
        doc['next_slot'] = now + 3000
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
