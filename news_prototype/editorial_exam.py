"""Blind comparison on the archive; share only live quota accounting, not assessments."""
import json
from pathlib import Path
import random
import sys
import time

from key_rotation import Rotation
from news_prototype import editorial_preview as api, editorial_selection as desk
from news_prototype import editorial_worker as worker, editorial_store as store, editorial_env


Examiner = api.FreeModel


CONTROLS = ('librefilenow', 'iterx', 'tinypaws', 'windroid', 'heroes of might and magic iii',
            'lavender valley', 'kommersant/122834', 'anatobase', 'heroes 5: reborn')


def sample(db):
    rows = db.execute("""SELECT p.*, coalesce(group_concat(DISTINCT s.topic_hint),'') AS hints
        FROM publications p JOIN publication_sources ps USING(revision) LEFT JOIN source_status s USING(source_id)
        GROUP BY p.revision ORDER BY p.published_at DESC, p.revision LIMIT 3000""")
    cases, buckets, seen = {}, {}, set()
    for row in rows:
        title = row['title'].casefold()
        if title in seen:
            continue
        seen.add(title)
        topic = desk._profile(row)
        control = next((c for c in CONTROLS if c in title or c in row['url'].lower()), None)
        if control:
            cases.setdefault(control, (row, topic or 'science'))
        elif topic:
            buckets.setdefault(topic, []).append((row, topic))
    items = list(cases.values())
    while len(items) < 30:
        active = [v for v in buckets.values() if v]
        if not active:
            raise ValueError('Недостаточно материалов')
        items.extend(v.pop(0) for v in active)
    items = items[:30]
    random.Random(675).shuffle(items)
    return [(row, topic, desk.PROFILES[topic]) for row, topic in items]


def compare(client, items, size):
    calls = client.meter = []
    results, errors = {}, []
    start = time.monotonic()
    for i in range(0, len(items), size):
        if client.paused():
            raise SystemExit('PAUSE')
        try:
            print(f'Материалы {i+1}–{i+size} из {len(items)}', flush=True)
            batch = api.evaluate_batch(client, items[i:i+size])
            for n, raw in enumerate(batch, i+1):
                try:
                    value = desk._assessment(raw)
                    if not {'section','hook'} <= value.keys():
                        raise desk.BatchError('fields')
                    results[str(n)] = value
                except desk.BatchError:
                    errors.append('fields')
        except desk.BatchError:
            errors.append('format')
        except ValueError as exc:
            errors.append(type(exc).__name__)
            break
    return dict(results=results, errors=errors, seconds=round(time.monotonic()-start, 2), calls=calls)


def compact(report):
    for i, title in enumerate(report['titles'], 1):
        print(i, json.dumps(title[:85], ensure_ascii=False))
    for label, run in report['runs'].items():
        print(label, 'выбрано:', *[i for i,r in run['results'].items()
              if r['section'] != 'skip' and r['score'] >= 7],
              'ответов:', len(run['results']), '/30')


def show(report, reveal):
    for i, title in enumerate(report['titles'], 1):
        print(i, json.dumps(title[:110], ensure_ascii=False))
        for label, run in report['runs'].items():
            r = run['results'].get(str(i))
            if r:
                print(label, r['score'], r['section'], r['hook'], json.dumps(r['reason'], ensure_ascii=False))
    for label, run in report['runs'].items():
        print(label, len(run['results']), '/30', run['errors'])
        if reveal:
            calls = run['calls']
            print(run['model'], 'пакет', run['size'], run['seconds'], 'с',
                  'HTTP', [c.get('status') for c in calls], 'токены', [c.get('total_tokens') for c in calls])


def run(root, db, path, lite=False):
    items = sample(db)
    values = editorial_env.read(root.parent)
    pools = {p: Rotation(worker._parse_keys(k, values[k])) for p, k in
             [('gemini','GEMINI_KEYS'), ('groq','GROQ_KEYS'), ('openrouter','OPENROUTER_KEYS')] if values.get(k)}
    models = [('gemini', api.FLASH), *api.DIRECT.items(), ('groq','openai/gpt-oss-120b')]
    if not lite and 'openrouter' in pools:
        try:
            models.extend(('openrouter', m) for m in api.free_catalog()[:2])
        except (ValueError, OSError, KeyError, TypeError):
            print('Нет каталога OpenRouter')
    jobs = [(p,m,5) for p,m in models if p in pools]
    if 'gemini' in pools:
        jobs.extend(('gemini',api.FLASH,size) for size in (10,15))
    if lite:
        jobs = [('gemini', api.DIRECT['gemini'], size) for size in (5,10,15) if 'gemini' in pools]
    if not jobs:
        raise SystemExit('Нет настроенных моделей')
    labels = random.SystemRandom().sample('ABCDEFGH', len(jobs))
    report = dict(titles=[row['title'] for row, *_ in items], runs={})
    for label, (provider, model, size) in zip(labels, jobs):
        client = Examiner(db, key=pools[provider], model=model, provider=provider,
                          confirmed=True, limits=store.PROVIDER_LIMITS)
        client.paused = (root / 'PAUSE').exists
        result = compare(client, items, size)
        report['runs'][label] = dict(result, model=model, size=size)
        report['runs'] = dict(sorted(report['runs'].items()))
        worker.write_json(path, report)
        print('Завершено', len(report['runs']), '/', len(jobs), flush=True)
    compact(report)


def main(root, args):
    path = root / 'exam.json'
    if args == ['short']:
        return compact(json.loads(path.read_text()))
    if args in (['show'], ['reveal']):
        return show(json.loads(path.read_text()), args == ['reveal'])
    if args == ['lite']:
        path = root / 'exam-lite.json'
    if args not in (['run'], ['lite']) or not (root/'editorial.db').is_file() or (root/'PAUSE').exists():
        raise SystemExit('Нужен архив без PAUSE: exam run | show | reveal')
    with worker.exclusive(root/'trial', reserve_bytes=4*1024**3), store.open_store(root/'editorial.db') as db:
        run(root, db, path, lite=bool(args == ['lite']))
        if args == ['lite']:
            show(json.loads(path.read_text()), True)


if __name__ == '__main__':
    main(Path(sys.argv[1]), sys.argv[2:])
