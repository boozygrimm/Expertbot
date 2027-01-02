"""Bounded read-only capability checks, executed on the lab VM."""

def model_index(fetch):
    import re
    groups, seen = {}, set()
    result = dict(models=groups, complete=False, skipped=0)
    for page in range(1, 11):
        status, body = fetch(f'/ai/models/search?page={page}&per_page=100')
        result.update(http=status, pages=page)
        rows = body.get('result')
        if status != 200 or body.get('success') is not True or not isinstance(rows, list):
            break
        before = len(seen)
        result.setdefault("page_sizes", []).append(len(rows))
        for row in rows:
            name = row.get('name') if isinstance(row, dict) else None
            if not isinstance(name, str) or not re.fullmatch(r'@[\w.-]+/[\w.-]+/[\w./:-]{1,120}', name, re.ASCII):
                result['skipped'] += 1
                continue
            task = row.get('task') or {}
            label = task.get('name') if isinstance(task, dict) else None
            if not isinstance(label, str) or not re.fullmatch('[a-zA-Z0-9 /_-]{1,60}', label):
                label = 'other'
            if name not in seen:
                if sum(map(len, seen)) + len(name) > 14000:
                    return result
                groups.setdefault(label, []).append(name)
                seen.add(name)
        info = body.get('result_info') or {}
        total = info.get('total_count')
        if type(total) is int:
            result['total'] = total
            if len(seen) == total and not result['skipped']:
                result['complete'] = True
                break
        if not rows or before == len(seen) or info.get('total_pages') == page:
            break
    return result


def cloud_passport(account, headers):
    import http.client
    import json
    import re
    from datetime import datetime, timezone
    stopped = False

    def fetch(suffix, query=None):
        nonlocal stopped
        if stopped:
            return None, {}
        conn = http.client.HTTPSConnection('api.cloudflare.com', timeout=4)
        status = None
        try:
            if query:
                conn.request('POST', '/client/v4/graphql', json.dumps({'query': query}),
                             {**headers, 'Content-Type': 'application/json'})
            else:
                conn.request('GET', '/client/v4/accounts/' + account + suffix, headers=headers)
            response = conn.getresponse()
            status = response.status
            stopped = status in (401, 429)
            data = json.loads(response.read(4194304))
            return status, data if isinstance(data, dict) else {}
        except (OSError, ValueError, http.client.HTTPException):
            return status, {}
        finally:
            conn.close()

    report = model_index(fetch)
    report['utc'] = datetime.now(timezone.utc).isoformat()
    for key, suffix in [('queues', '/queues'), ('vectorize', '/vectorize/v2/indexes'),
                        ('gateway', '/ai-gateway/gateways')]:
        status, data = fetch(suffix)
        report[key] = dict(http=status, ok=status == 200 and data.get('success') is True)
    status, data = fetch('', 'query { __schema { types { name } } }')
    types = ((data.get('data') or {}).get('__schema') or {}).get('types') or []
    report['analytics'] = dict(http=status, schema=bool(types), candidates=[t['name'] for t in types
        if re.fullmatch(r'\w*(?:workersai|neurons|aiinference)\w*', t.get('name',''), re.I | re.ASCII)][:30])
    report["usage"] = inference_stats(fetch, account)
    return report


def inference_stats(fetch, account):
    from datetime import datetime, timezone
    status, body = fetch('', '''query {
        totals: __type(name:"AccountAiInferenceAdaptiveGroupsSum") { fields { name } }
        filters: __type(name:"AccountAiInferenceAdaptiveGroupsFilter_InputObject") { inputFields { name } }
    }''')
    data = body.get('data') or {}
    fields = [x['name'] for x in (data.get('totals') or {}).get('fields', [])]
    filters = [x['name'] for x in (data.get('filters') or {}).get('inputFields', [])]
    result = dict(http=status, sums=fields[:30], filters=[k for k in filters if k.endswith('_geq')][:15])
    period = next((k for k in ('datetime', 'date') if k+'_geq' in filters and k+'_leq' in filters), None)
    if not period:
        return result
    now = datetime.now(timezone.utc)
    day = now.strftime('%Y-%m-%d')
    start, end = (day+'T00:00:00Z', now.strftime('%Y-%m-%dT%H:%M:%SZ')) if period == 'datetime' else (day, day)
    metrics = [k for k in fields if k.lower() in ('neurons','totalneurons','requests','inputtokens','outputtokens','totalinputtokens','totaloutputtokens')]
    selection = 'count' + (' sum { ' + ' '.join(metrics) + ' }' if metrics else '')
    query = '''query { viewer { accounts(filter:{accountTag:"%s"}) {
      aiInferenceAdaptiveGroups(limit:1,filter:{%s_geq:"%s",%s_leq:"%s"}) { %s }
    } } }''' % (account, period, start, period, end, selection)
    status, body = fetch('', query)
    result.update(query=status, day=day)
    if body.get('errors'):
        return result
    try:
        row = body['data']['viewer']['accounts'][0]['aiInferenceAdaptiveGroups'][0]
        values = dict(row.get('sum') or {}, count=row.get('count'))
        result['observed'] = {k:values[k] for k in metrics + ['count'] if type(values.get(k)) in (float, int)}
    except (KeyError, IndexError, TypeError):
        pass
    return result
