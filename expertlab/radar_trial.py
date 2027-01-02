"""Paired writer rehearsal. Bundled after radar_rules.py by the main-only relay."""
from collections import Counter
from datetime import datetime, timezone
import json
from pathlib import Path
import sys


# Controlled paraphrases, not verbatim source material. No class labels in the model input.
CASES = [
    ('Новый конструктор игровых персонажей', 'games',
     'Авторы показали конструктор для небольших игровых команд. Художник рисует героя с разных сторон. '
     'Программа строит объём по контурам проекций и автоматически добавляет скелет для анимации. '
     'Геометрия рассчитывается на процессоре. Пока разработчики называют сборку экспериментальной.'),
    ('В музее открылась выставка по истории географии', 'science',
     'Сегодня в музее открылась выставка старинных географических карт. Коллекционеры принесли более ста '
     'экземпляров с видами города. Центральное место занимает карта старого города. Вход свободный.'),
    ('Обновился справочник сервисов', 'technology',
     'Создатели справочника опубликовали новую версию. Каталог пока содержит и временные предложения. '
     'Скрипт ежедневно находит адреса API и проверяет доступность списка моделей. '
     'Ответ сервера сам по себе не доказывает, что сервис разрешает генерацию бесплатно.'),
    ('Сборная выиграла товарищескую встречу', 'games',
     'Городская команда победила в турнире по виртуальному футболу со счётом 2:1. Решающий гол забили на последней '
     'минуте. Капитан посвятил победу тренеру. В программу праздника вошла анимация для детей на стадионе.'),
]


def archived(state):
    # Previously saved lab issue only. No production mounts, live searches or subscriber data.
    try:
        def read(name):
            path = state/(name+'.json')
            if path.resolve() != path or path.stat().st_size > 32000000:
                raise ValueError('archive')
            return json.loads(path.read_text())
        sources, evidence = read('sources'), read('evidence')
        selected = []
        for entry in evidence.values():
            for ref in entry['sources']:
                text = sources.get(ref, {}).get('text')
                if isinstance(text, str) and len(text) >= 250:
                    selected.append((entry['headline'][:180],entry['topic'],text[:2400]))
                    break
            if len(selected) == 2:
                break
        return selected
    except (KeyError, TypeError, ValueError, OSError, AttributeError):
        return []


def trial(out):
    sys.path.insert(0, str(Path.cwd()))
    from news_prototype import editorial_preview as p, editorial_worker as w, editorial_env, editorial_store as store
    from key_rotation import Rotation
    root = out.parents[1]
    now = datetime.now(timezone.utc)
    meter, rows = [], []

    def save(stage):
        tmp = out/'progress'
        tmp.write_text(json.dumps(dict(stage=stage, calls=len(meter), rows=rows)))
        tmp.replace(out/'report.json')

    cases = CASES + archived(root/'state')
    for title, topic, _ in cases:
        p.voice.question(topic, title)
    save('starting')
    keys = Rotation(w._parse_keys('GEMINI_KEYS', editorial_env.read(root)['GEMINI_KEYS']))
    with store.open_store(out/'radar.db') as db:
        model = p.FreeModel(db, key=keys, model=p.FLASH, limits=store.PROVIDER_LIMITS,
                            provider='gemini', confirmed=True, gemini=dict(review_model=p.FLASH, attempts=1))
        model.meter = meter
        for i,(title,topic,text) in enumerate(cases):
            if i+1 < FIRST:
                continue
            url = f'https://example.org/news/{i}'
            ref = store.record_publication(db, dict(source_id='wire',url=url,title=title,published_at=now.isoformat()),observed_at=now)
            docs = {ref:dict(url=url,origin=url,primary=True,author='Редакция',text=text,published_at=now.isoformat())}
            for enabled in (bool(i%2), not bool(i%2)):
                row = dict(case=i+1, archive=i>=len(CASES), radar=enabled)
                rows.append(row)
                save('review')
                class Probe:
                    prompt = PROMPT
                    def capture(self, fingerprint, value, documents):
                        row['offered'] = value is not None
                        signal = extract(value, documents)
                        if signal:
                            row.update(topic=signal['topic'],kind=signal['kind'])
                before = len(meter)
                group = dict(event_id=str(i+1)*64, topic=topic, reports=[dict(revision=ref)])
                stats = Counter()
                try:
                    story, errors = p._story(db,1,group,docs,model,{}, {},stats,1,p.writing_style('1'),None,now,[],
                                             radar=Probe() if enabled else None)
                    row['rejection'] = errors[0] if errors else None
                    row.update(valid=bool(story), chars=len(story or ''), capture_errors=stats['radar_errors'],
                               marker='radar' in (story or '').casefold())
                except Exception as exc:
                    row.update(error=type(exc).__name__)
                if len(meter) != before+1:
                    save('stopped')
                    return
                row.update({k:meter[-1][k] for k in ('status','model_version','prompt_tokens','completion_tokens',
                           'total_tokens','elapsed_ms','finish_reason','reason','pause_scope','resume_at') if k in meter[-1]})
                if row['status'] != 200 or 'error' in row:
                    save('stopped')
                    return
        save('done')


if __name__ == '__main__':
    trial(Path(sys.argv[1]))
