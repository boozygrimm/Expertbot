"""One owner-selected story. Independent preview; never put it into automatic delivery."""
import asyncio
from datetime import datetime
import hashlib
import json
import os
from pathlib import Path
import sys
import tempfile
from urllib.parse import urlsplit

from key_rotation import Rotation
from news_prototype import article_fetch, editorial_channel, editorial_cycle, editorial_hourly
from news_prototype import editorial_intake, editorial_preview as api, editorial_store, editorial_worker as worker


class DraftError(ValueError):
    """Only safe diagnostics, never raw provider responses."""


async def read(url, now):
    url = article_fetch.validate_url(url)
    if worker._project_name(url.rstrip('/')):
        url = url.rstrip('/').lower()
        page = await worker.project_document(dict(url=url, published_at=now.isoformat()), lead=True)
        text = page['text']
    else:
        page = await article_fetch.fetch_article(url, for_review=True)
        text = page['summary']
        if page['metadata'].get('kind') != 'telegram':
            url = article_fetch.validate_url(page['resolved_url'])
    meta = page['metadata']
    if meta.get('restricted') or meta.get('conflict') or not text.strip() or editorial_intake.risk_flags(text):
        raise ValueError('Нет доступного материала')
    return url, page, text


def compose(model, now, topic, url, page, text, tone):
    with editorial_store.open_store(':memory:') as db:
        item = dict(title=(page.get('title') or text).strip()[:300], url=url,
                    published_at=now.isoformat(), source_id='manual')
        ref = editorial_store.record_publication(db, item, observed_at=now)
        row = db.execute('SELECT * FROM publications WHERE revision=?', (ref,)).fetchone()
        url = row['url']
        doc = dict(url=url, origin=url, text=text, full_text=True, primary=False, discovered=True,
                   published_at=row['published_at'], author=page['metadata'].get('author') or urlsplit(url).hostname)
        group = dict(event_id=hashlib.sha256(('manual:'+url).encode()).hexdigest(), topic=topic,
                     reports=[dict(revision=ref, reason='Выбор владельца. Объясни событие незнакомому с темой читателю.')])
        result = api.preview(db, 1, now=now, day=now.date(), slot='morning', model=model, tone=tone,
                             prepared=[group], reviews=1, documents={ref:doc})
        if not result['posts']:
            event = group['event_id']
            reason = result['skipped'].get(event, ['unknown'])[0]
            trace = result['review_trace'].get(event) or {}
            label = {
                'citation_format': 'Неверный формат привязки факта к источнику',
                'review_reference': 'Неверный номер документа или фрагмента',
                'review_api_error': 'Обе модели сейчас недоступны',
                'insufficient_facts': 'Журналист не нашёл достаточно материала',
                'unsupported_number': 'В тексте обнаружены неподтверждённые числа',
                'review_failed': 'Сбой обработки ответа журналиста',
            }.get(reason, 'Статья не прошла обработку')
            detail = trace.get('failure') or trace.get('reference') or trace.get('invalid_field') or ''
            raise DraftError(f'{label} ({reason}). Прочитано: {len(text)} знаков. {detail}')
        return result['posts'][0], {ref:page}


def create(root, topic, url):
    if topic not in api.SECTIONS or (root/'PAUSE').exists():
        raise ValueError('Проверьте рубрику и PAUSE')
    now = datetime.now(editorial_hourly.ZONE)
    cfg = editorial_channel.settings(root)
    keys = Rotation(editorial_cycle.credentials(root)['gemini'])
    address, page, text = asyncio.run(read(url, now))
    with editorial_store.open_store(root/'editorial.db' if (root/'trial.json').exists() else root.parent/'manual-usage.db', max_bytes=256*1024**2) as db:
        clients = {}
        for key, name in [('flash',api.FLASH), ('gemini',api.DIRECT['gemini'])]:
            client = api.FreeModel(db, key=keys, model=name, provider='gemini', confirmed=True,
                                   limits=editorial_store.PROVIDER_LIMITS)
            client.paused = (root/'PAUSE').exists
            clients[key] = client
        post, pages = compose(api.ProviderRoutes(clients, writer=cfg['writer']), now, topic,
                              address, page, text, worker.read_tone(root))
    with tempfile.TemporaryDirectory(dir=root.parent) as folder:
        dest = Path(folder)
        if os.getenv('NEWS_ART_ROOT') == str(root.resolve()):
            os.environ['NEWS_ART_ROOT'] = str(dest.resolve())
        asyncio.run(editorial_channel.render(dest, [post], pages, now, cfg, (root/'PAUSE').exists))
        plan = json.loads((dest/'channel-plan.json').read_text())
        plan['items'] = [item for item in plan['items'] if 'index' not in item]
        worker.write_json(root.parent/'manual.json', plan)
    return post['story']


if __name__ == '__main__':
    if len(sys.argv) != 4:
        sys.exit('Использование: ./news story science|technology|ai|games|github https://...')
    try:
        root = Path(sys.argv[1])
        if os.getenv('NEWS_STORY_LOCK') == '1':
            import fcntl
            lock = (root.parent/'bootstrap.lock').open('a')
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        print(create(root, sys.argv[2], sys.argv[3]))
    except DraftError as exc:
        sys.exit(f'Черновик не создан. {exc}')
    except Exception as exc:
        sys.exit(f'Новый черновик не создан ({type(exc).__name__}). Проверьте ссылку, PAUSE и доступность Gemini.')
