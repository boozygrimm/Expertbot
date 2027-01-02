"""One fixed zero-price route, one key, no retries or automatic fallbacks."""
import json
from datetime import datetime, timezone
from pathlib import Path
import sys

MODEL = 'google/gemma-4-26b-a4b-it:free'


def packet(prompt):
    return dict(model=MODEL, messages=[dict(role='user', content=prompt)], temperature=0,
                max_tokens=200, provider=dict(allow_fallbacks=False,
                                             max_price=dict(prompt=0, completion=0, request=0)))


def run(out):
    import requests
    sys.path.insert(0, str(Path.cwd()))
    from news_prototype import editorial_env, editorial_worker, editorial_preview
    root = out.parents[1]
    row = dict(stage='stopped', model=MODEL)
    try:
        if MODEL not in editorial_preview.free_catalog():
            row['reason'] = 'not_listed_free'
            return
        key = editorial_worker._parse_keys('OPENROUTER_KEYS', editorial_env.read(root)['OPENROUTER_KEYS'])[0]
        day = datetime.now(timezone.utc).date().isoformat()
        (root/('router-radar-'+day)).touch(mode=0o600, exist_ok=False)
        with requests.Session() as session:
            session.trust_env = False
            with session.post('https://openrouter.ai/api/v1/chat/completions',
                              headers={'Authorization':'Bearer '+key}, json=packet(classification_prompt(CONTROLS)),
                              timeout=(5,40), allow_redirects=False, stream=True) as response:
                row['http'] = response.status_code
                if response.status_code != 200:
                    return
                body = json.loads(response.raw.read(1048576, decode_content=True))
        usage = body.get('usage') or {}
        row['usage'] = {k:usage[k] for k in ('prompt_tokens','completion_tokens','cost')
                        if type(usage.get(k)) in (int,float)}
        choice = body['choices'][0]
        row['truncated'] = choice.get('finish_reason') == 'length'
        try:
            row['labels'] = radar_labels(choice['message']['content'])
        except ValueError as exc:
            row['reason'] = str(exc) if str(exc) in ('schema','label','shape','json','missing_text') else 'invalid'
            return
        row['stage'] = 'done'
    except FileExistsError:
        row['reason'] = 'reserved'
    except Exception:
        row['reason'] = 'incomplete'
    finally:
        tmp = out/'pending'
        tmp.write_text(json.dumps(row))
        tmp.replace(out/'report.json')


if __name__ == '__main__':
    run(Path(sys.argv[1]))
