"""Metadata only, inside the isolated paper job. No inference and no configurable URLs."""
from datetime import datetime, timezone
import json
from pathlib import Path
import sys


def matches(rows, field, targets):
    names = {r[field] for r in rows if isinstance(r, dict) and isinstance(r.get(field), str)}
    return {model:model in names for model in targets}


def router_report(rows, defaults):
    import re
    names = [r for r in rows if isinstance(r,dict) and isinstance(r.get('id'),str)]
    result = dict(listed=matches(names,'id',defaults), candidates=[])
    for row in names:
        if not re.fullmatch(r'[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+:free', row['id']):
            continue
        prices = row.get('pricing') or {}
        if not all(re.fullmatch(r'0(?:\.0+)?',str(prices.get(k,'0' if k=='request' else '')))
                   for k in ('prompt','completion','request')):
            continue
        arch = row.get('architecture') or {}
        if 'text' not in (arch.get('output_modalities') or []):
            continue
        result['candidates'].append(dict(model=row['id'], vision='image' in (arch.get('input_modalities') or [])))
    result['candidates'] = result['candidates'][:30]
    return result


def trial(out):
    import requests
    sys.path.insert(0, str(Path.cwd()))
    from news_prototype import editorial_preview as preview, editorial_worker as worker, editorial_env
    values = editorial_env.read(out.parents[1])
    report = dict(utc=datetime.now(timezone.utc).isoformat(), stage='done')
    for provider in ('groq', 'gemini', 'openrouter', 'hf'):
        row = report[provider] = {}
        try:
            if provider == 'openrouter':
                models = preview.free_catalog()
                row.update(eligible=len(models), defaults=matches([dict(id=m) for m in models], 'id', DEFAULT_IDS[provider]))
            headers = {}
            if provider == 'openrouter':
                url = 'https://openrouter.ai/api/v1/models'
            elif provider == 'hf':
                url = 'https://huggingface.co/api/models/intfloat/multilingual-e5-small'
            else:
                name = provider.upper()+'_KEYS'
                if not values.get(name):
                    row['configured'] = False
                    continue
                key = worker._parse_keys(name, values[name])[0]
                if provider == 'groq':
                    url = 'https://api.groq.com/openai/v1/models'
                    headers = {'Authorization':'Bearer '+key}
                else:
                    url = 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000'
                    headers = {'x-goog-api-key':key}
            with requests.Session() as session:
                session.trust_env = False
                with session.get(url, headers=headers, allow_redirects=False, stream=True, timeout=(4,10)) as response:
                    row['http'] = response.status_code
                    if response.status_code != 200:
                        continue
                    body = json.loads(response.raw.read(6_000_000, decode_content=True))
            if provider == 'openrouter':
                row.update(router_report(body['data'], DEFAULT_IDS[provider]))
            elif provider == 'hf':
                row.update(identity=body.get('id') == 'intfloat/multilingual-e5-small',
                           public=body.get('private') is False, ungated=body.get('gated') is False)
            elif provider == 'groq':
                rows = [r for r in body['data'] if r.get('active') is True]
                row.update(active=len(rows), defaults=matches(rows,'id',DEFAULT_IDS[provider]))
            else:
                ids = ['models/'+m for m in DEFAULT_IDS[provider]]
                rows = [r for r in body['models'] if 'generateContent' in r.get('supportedGenerationMethods', [])]
                row.update(generation=len(rows), more=bool(body.get('nextPageToken')), defaults=matches(rows,'name',ids))
        except Exception:
            row['incomplete'] = True
    path = out/'pending'
    path.write_text(json.dumps(report))
    path.replace(out/'report.json')


if __name__ == '__main__':
    trial(Path(sys.argv[1]))
