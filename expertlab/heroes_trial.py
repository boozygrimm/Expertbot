"""Live planning on controlled cards, not a historical edition or a publishable plan."""
from collections import Counter
from datetime import datetime, timezone
import json
from pathlib import Path
import sys

sys.path.insert(0,str(Path.cwd()))
from news_prototype import editorial_worker as w, editorial_preview as p, editorial_meeting as m
from news_prototype import editorial_env, editorial_store as store


def trial(out):
    now = datetime.now(timezone.utc)
    rows = [
        ('games','Heroes of Might and Magic III Remake','Steam: страница стратегии, описание игры, приложение 3809850.'),
        ('science','Запах цветов помогает пчёлам выбрать маршрут','Эксперимент по навигации пчёл.'),
        ('games','Герои III: второй сетевой тест 23–24 января','Rozetked: второй сетевой тест Heroes of Might and Magic III Remake назначен на 23–24 января.'),
        ('science','Обнаружен новый вид жуков','Описание нового вида жуков в музейной коллекции.'),
        ('games','Heroes III Remake: открылась регистрация','iXBT 15 октября: начат приём заявок на тестирование Heroes of Might and Magic III Remake.'),
        ('science','У бабочек изучили окраску крыльев','Наблюдение за формированием узоров на крыльях бабочек.')]
    docs,groups,meter = {},[],[]
    keys = w.Rotation(w._parse_keys('GEMINI_KEYS',editorial_env.read(out.parents[1])['GEMINI_KEYS']))
    with store.open_store(out/'fixture.db') as db:
        for i,(topic,title,text) in enumerate(rows):
            url = f'https://example.org/news/{i}'
            ref = store.record_publication(db,dict(source_id='wire',url=url,title=title,published_at=now.isoformat()),observed_at=now)
            docs[ref] = dict(url=url,origin=url,author='Источник',text=text,primary=True,full_text=True,published_at=now.isoformat(timespec='microseconds'))
            groups.append(dict(event_id=str(i)*64,topic=topic,score=8,reports=[dict(revision=ref,summary=text)]))
        def client(name):
            model = p.FreeModel(db,key=keys,model=name,limits=store.PROVIDER_LIMITS,provider='gemini',confirmed=True,gemini=dict(review_model=p.FLASH))
            model.meter = meter
            return model
        merged,extras,skip = m.meeting(db,groups,docs,{},[],client(p.DIRECT['gemini']),p.RULES,lambda g,d:p.source_problem(db,g,d))
        games = [g for g in merged if g['topic']=='games']
        check = len(games)==1 and games[0]['event_id']==groups[2]['event_id'] and set(skip)=={groups[i]['event_id'] for i in (0,4)}
        posts = []
        if check:
            posts = p.preview(db,1,now=now,day=now.date(),slot='morning',model=client(p.FLASH),prepared=games,documents=docs,dossiers=extras,reviews=1)['posts']
            if posts:
                (out/'1.txt').write_text(posts[0]['story'])
        return dict(stage='done',correct_lead_and_groups=check,remaining=len(merged),kept=[int(g["event_id"][0])+1 for g in merged],pages=len(posts),calls=dict(Counter(i['stage'] for i in meter)))


out = Path(sys.argv[1])
(out/'report.json').write_text(json.dumps(trial(out)))
