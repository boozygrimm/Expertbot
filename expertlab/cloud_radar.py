"""Fixed anonymous controls only. No production documents or private registry."""


def similarity(vectors):
    import math
    if len(vectors) != 6 or len({len(v) for v in vectors}) != 1:
        raise ValueError('shape')
    normalized = []
    for vector in vectors:
        norm = math.hypot(*vector)
        if not math.isfinite(norm) or not norm:
            raise ValueError('norm')
        normalized.append([v/norm for v in vector])
    return [[round(sum(a*b for a, b in zip(query, doc)), 4) for doc in normalized[2:]]
            for query in normalized[:2]]


def radar_labels(text):
    import json
    if not isinstance(text, str):
        raise ValueError('missing_text')
    text = text.strip()
    if text.startswith('```json\n') and text.endswith('\n```'):
        text = text[8:-4]
    try:
        rows = json.loads(text)
    except json.JSONDecodeError:
        raise ValueError('json') from None
    if not isinstance(rows, list) or len(rows) != 4:
        raise ValueError('shape')
    labels = []
    for row in rows:
        if not isinstance(row, dict) or set(row) != {'topic', 'kind'}:
            raise ValueError('schema')
        if row['topic'] not in ('motion','discovery','none') or row['kind'] not in ('method','tool','risk','none'):
            raise ValueError('label')
        labels.append([row['topic'], row['kind']])
    return labels


def classification_prompt(controls):
    import json
    return ('Классифицируй четыре независимые заметки по порядку. Ищем переносимые технические '
                  'методы, инструменты и риски. motion — создание и анимация 3D-персонажей, discovery — '
                  'поиск API и проверка квот, none — нет связи. Верни только JSON-массив из четырёх объектов '
                  'с полями topic (motion, discovery, none) и kind (method, tool, risk, none). '
                  'Для нерелевантных оба поля none. Заметки: '+json.dumps(controls, ensure_ascii=False))


def cloud_radar(folder, account, report, controls):
    import datetime
    import http.client
    import json
    import os
    import re
    import stat
    result = {}
    if not report.get('subscriptions', {}).get('empty') or not report.get('ai', {}).get('ok') or any(
            r.get('http') == 429 for r in report.values()):
        return {'state':'blocked'}
    try:
        path = folder/'artist.json'
        info = path.lstat()
        if info.st_uid != os.getuid() or info.st_mode != stat.S_IFREG | 0o600:
            return {'state':'permissions'}
        data = json.loads(path.read_text())
        if data['account'] != account or not re.fullmatch('[a-zA-Z0-9._~-]{20,512}', data['token']):
            return {'state':'configuration'}
        day = datetime.datetime.now(datetime.timezone.utc).date().isoformat()
        (folder/('radar-v1-'+day)).touch(mode=0o600, exist_ok=False)
        questions = ['Как превратить рисунки в подвижную трёхмерную модель персонажа?',
                     'Как автоматически находить и регулярно перепроверять доступные программные интерфейсы?']
        prompt = classification_prompt(controls)
        for key, model, packet in [
            ('embedding','@cf/baai/bge-m3', dict(text=questions+controls)),
            ('classification','@cf/meta/llama-3.3-70b-instruct-fp8-fast',
             dict(messages=[dict(role='user', content=prompt)], max_tokens=200, temperature=0))]:
            row = result[key] = {}
            conn = http.client.HTTPSConnection('api.cloudflare.com', timeout=22)
            try:
                conn.request('POST','/client/v4/accounts/'+account+'/ai/run/'+model,
                             json.dumps(packet), {'Content-Type':'application/json','Authorization':'Bearer '+data['token']})
                response = conn.getresponse()
                row['http'] = response.status
                body = json.loads(response.read(1048576))
                if response.status != 200 or not body.get('success'):
                    break
                output = body['result']
                if key == 'embedding':
                    row['cosine'] = similarity(output['data'])
                    row['dimensions'] = len(output['data'][0])
                else:
                    try:
                        row['labels'] = radar_labels(output.get('response') if isinstance(output, dict) else None)
                    except ValueError as exc:
                        row['invalid'] = str(exc) if str(exc) in ('schema','label','shape','json','missing_text') else 'invalid'
                        result['incomplete'] = True
            finally:
                conn.close()
    except FileExistsError:
        return {'state':'reserved'}
    except Exception:
        result['incomplete'] = True
    return result
