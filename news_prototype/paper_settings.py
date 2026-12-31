"""Owner settings exchanged during the existing authenticated courier check-in."""
from news_prototype import editorial_channel as channel
from news_prototype.editorial_preview import TONES

KEY = 'editorial-settings-v1'


def validate(values):
    if not isinstance(values, dict) or set(values)!=set(channel.DEFAULTS)|{'tone'}:
        raise ValueError('incomplete settings')
    if values['tone'] not in TONES:
        raise ValueError('tone')
    channel.validated({k:v for k,v in values.items() if k!='tone'})
    return values


async def observe(collection, packet, now):
    values = validate(packet['values'])
    report = packet.get('report', {})
    if not isinstance(report,dict) or set(report)-{'started','result','sources','preview','seconds'}:
        raise ValueError('report')
    await collection.update_one({'_id':KEY}, {'$set':dict(values=values, seen=now, report=report)}, upsert=True)
    doc = await collection.find_one({'_id':KEY})
    change = doc.get('change')
    if change and values[change['field']]==change['value']:
        await collection.update_one({'_id':KEY,'change':change},{'$unset':{'change':''}})
        return None
    return change


async def request_change(collection, doc, field, value):
    if field not in doc['values']:
        raise ValueError('field')
    if field not in ('tone','images'):
        value = int(value)
    validate(doc['values'] | {field:value})
    if doc.get('change') or doc['values'][field]==value:
        return doc.get('change')
    change = dict(field=field,value=value)
    result = await collection.update_one({'_id':KEY,'values':doc['values'],'change':{'$exists':False}},
                                         {'$set':{'change':change}})
    if not result.matched_count:
        raise ValueError('refresh settings')
    return change


def snapshot(state):
    import json
    from news_prototype.editorial_bridge import read_tone
    values = channel.settings(state) | {'tone':read_tone(state)}
    path = state/'diagnostics.json'
    report = {}
    if path.is_file():
        data = json.loads(path.read_text())
        report = {k:data[k] for k in ('started','result','seconds') if k in data}
        report['sources'] = {k:v for k,v in data.get('sources',{}).items()
                             if k in ('with_items','total','unique') and type(v)==int}
        preview = data.get('preview') or {}
        if 'approved_documents' in preview:
            report['preview'] = dict(approved_documents=preview['approved_documents'],
                                     stats=dict(included=preview.get('stats',{}).get('included',0)))
    return dict(values=values, report=report)


def apply(state, change):
    from news_prototype.editorial_bridge import write_json
    field, value = change['field'], change['value']
    current = snapshot(state)['values']
    updated = validate(current | {field:value})
    if field=='tone':
        write_json(state/'tone.json',value)
    else:
        updated.pop('tone')
        write_json(state/'channel.json',updated)
