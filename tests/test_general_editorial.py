from collections import Counter
from datetime import datetime, timezone
import os

import pytest
from tests._testmongo import AVAILABLE, make_test_client, make_test_db

os.environ.setdefault('MONGO_URI', 'mongodb://localhost:27017')
os.environ.setdefault('TELEGRAM_TOKEN', '123456:TESTTOKEN')
from news_prototype import general_auto, general_editorial, general_queue

NOW = datetime(2026, 1, 2, 8, tzinfo=timezone.utc)


@pytest.mark.parametrize('title,topic', [
    ('Новая нейросеть создаёт изображения', 'ai'),
    ('Компания представила процессор', 'technology'),
    ('Вышла новая видеоигра', 'games'),
    ('Режиссёр рассказал о новом фильме', 'cinema'),
    ('В музее открылась выставка', 'culture'),
    ('Физики провели эксперимент', 'science'),
    ('Клинические испытания вакцины завершены', 'health'),
    ('NASA отправит марсоход', 'space'),
    ('Учёные изучают климат океана', 'nature'),
    ('Животные вернулись в заповедник', 'animals'),
    ('Курс биткоина вырос', 'crypto'),
    ('Центробанк изменил процентную ставку', 'business'),
    ('Завод выпустил электромобиль', 'industry_transport'),
    ('Парламент объявил о выборах', 'politics_society'),
    ('Расследование завершено', 'law_investigations'),
    ('Футбол: стартовал чемпионат', 'sport'),
    ('Туризм и путешествия по стране', 'travel_life'),
    ('Необычная находка озадачила жителей', 'odd'),
    ('Археологи начали раскопки', 'history'),
    ('A new video game is coming', 'games'),
    ('New vaccine enters trial', 'health'),
])
def test_headline_topics_cover_broad_options(title, topic):
    result = general_editorial.assess(title, 'general')
    assert topic in result['topics']
    assert result['basis'] == 'headline'


def test_fallback_multitopic_and_ad_markers():
    assert general_editorial.assess('Событие произошло вчера', 'space')['topics'] == ['space']
    assert general_editorial.assess('Событие произошло вчера', 'unknown')['topics'] == ['general']
    multi = general_editorial.assess('Вакцина для животных', 'general')
    assert set(multi['topics']) == {'health', 'animals'}
    assert general_editorial.choose_topic(multi, Counter({'health': 3})) == 'animals'
    assert general_editorial.assess('Реклама: подписка на журнал')['defer_reason'] == 'advertising_marker'
    assert general_editorial.assess('Подарок подписчикам #реклама')['defer_reason'] == 'advertising_marker'
    assert general_editorial.assess('Исследователи изучили влияние рекламы на детей')['defer_reason'] is None
    assert 'animals' not in general_editorial.assess('Китай объявил о новых планах')['topics']


@pytest.mark.asyncio
async def test_topic_balance_uses_headline_not_just_publisher():
    db = make_test_db()
    ai_key = await general_queue.add_news(db, 'https://example.com/ai', now=NOW)
    sport_key = await general_queue.add_news(db, 'https://example.com/sport', now=NOW)
    await db.news_general_candidates.update_one({'_id': ai_key}, {'$set': {
        'title': 'Нейросеть получила новые возможности', 'source_id': 'tass', 'topic_hint': 'general'}})
    await db.news_general_candidates.update_one({'_id': sport_key}, {'$set': {
        'title': 'Футбол: стартовал чемпионат страны', 'source_id': 'tass', 'topic_hint': 'general'}})
    await db.news_general_attempts.insert_one({'_id': 'previous', 'at': NOW, 'source_id': 'tass', 'topic_hint': 'ai'})
    chosen = await general_auto.pick(db, NOW)
    assert chosen['_id'] == sport_key
    assert chosen['topic_hint'] == 'sport' and chosen['topic_basis'] == 'headline'


@pytest.mark.asyncio
async def test_ads_and_similar_stories_are_deferred_but_manually_selectable():
    db = make_test_db()
    first = await general_queue.add_news(db, 'https://example.com/first', now=NOW)
    duplicate = await general_queue.add_news(db, 'https://example.com/duplicate', now=NOW)
    advert = await general_queue.add_news(db, 'https://example.com/advert', now=NOW)
    await db.news_general_candidates.update_one({'_id': first}, {'$set': {
        'title': 'Учёные обнаружили новый редкий минерал на Луне', 'stage': 'draft_ready'}})
    await db.news_general_candidates.update_one({'_id': duplicate}, {'$set': {
        'title': 'Учёные обнаружили новые редкие минералы на Луне'}})
    await db.news_general_candidates.update_one({'_id': advert}, {'$set': {'title': 'Реклама: наш новый проект'}})
    assert await general_auto.pick(db, NOW) is None
    duplicate_item = await db.news_general_candidates.find_one({'_id': duplicate})
    advert_item = await db.news_general_candidates.find_one({'_id': advert})
    assert await general_auto.defer_reason(db, duplicate_item, NOW) == 'similar_headline'
    assert await general_auto.defer_reason(db, advert_item, NOW) == 'advertising_marker'
    assert await general_queue.reserve(db, duplicate, 123) is not None
    assert await general_queue.reserve(db, advert, 123) is not None
    assert await db.news_general_candidates.count_documents({}) == 3


def test_similarity_conservatively_respects_numbers_and_negations():
    original = 'Учёные обнаружили новый редкий минерал на Луне'
    assert general_auto.similar_title(original, 'Учёные обнаружили новые редкие минералы на Луне')
    assert not general_auto.similar_title(original, 'Учёные не обнаружили новые редкие минералы на Луне')
    assert not general_auto.similar_title('Учёные обнаружили 10 новых редких минералов на Луне',
                                           'Учёные обнаружили 20 новых редких минералов на Луне')
    assert not general_auto.similar_title('Новости сегодня', 'Новости сегодня')


@pytest.mark.parametrize('title', [
    'Путин встретился с лидерами', 'В Кремле обсудили встречу',
    'Трамп ответил журналистам', 'Зеленский выступил с заявлением',
    'МИД сделал заявление', 'В НАТО ответили', 'Госдума рассмотрит предложение',
])
def test_obvious_political_headlines_get_preliminary_label(title):
    assert 'politics_society' in general_editorial.assess(title)['topics']


@pytest.mark.parametrize('title,topic', [
    ('YouTube обновил приложение', 'internet'),
    ('Интернет и социальные сети изменились', 'internet'),
    ('Комик рассказал шутку', 'humor'),
    ('Мем стал популярным', 'humor'),
])
def test_additional_categories(title, topic):
    assert topic in general_editorial.assess(title)['topics']


@pytest.fixture
def desk():
    from news_prototype import editorial_store
    with editorial_store.open_store(':memory:') as db:
        yield db


def publish(db, key, title, at=NOW):
    from news_prototype import editorial_store
    return editorial_store.record_publication(db, dict(source_id='wire', url='https://example.org/' + key,
        title=title, published_at=at.isoformat()), observed_at=at)


def rate(row, topic, instructions):
    assert instructions
    episode = 'v2' if 'v2' in row['title'] else 'v1'
    return dict(score=5 if 'minor' in row['title'] else 9, confidence=0.95, tags=[topic],
                identity=['Product', 'release', episode], reason='Релиз', summary='Вышла версия')


def test_shortlist_profiles_grouping_freshness_and_cache(desk):
    from datetime import timedelta
    from news_prototype.editorial_selection import shortlist, PROFILES
    for i, title in enumerate(['Вышла видеоигра', 'Video game released', 'Video game v2',
                               'Мем недели', 'Физики провели эксперимент', 'Новый процессор',
                               'Реклама: видеоигра', 'Чемпионат по футболу', 'Процессор minor v2']):
        publish(desk, str(i), title)
    publish(desk, 'old', 'Мем дня', NOW-timedelta(days=2))
    options = dict(now=NOW, model='fixture', evaluate=rate)
    selected, stats = shortlist(desk, **options, budget=10)
    assert stats['attempts'] == 6 and stats['filtered'] == 3 and stats['below_threshold'] == 1
    assert {r['topic'] for r in selected} == set(PROFILES) - {'github', 'ai'}
    assert sorted(len(g['reports']) for g in selected if g['topic'] == 'games') == [1, 2]
    again, stats = shortlist(desk, **options, per_topic=1)
    assert stats['cached'] == 6 and not stats['attempts'] and len(again) == 3
    assert not shortlist(desk, **(options | {'model': 'new'}))[0]


def test_shortlist_invalid_results_cost_budget_not_cached(desk):
    from news_prototype.editorial_selection import shortlist
    publish(desk, '1', 'Процессор недели')
    publish(desk, '2', 'Процессор дня')
    def invalid(*args):
        return rate(*args) | {'score': float('nan')}
    result, stats = shortlist(desk, now=NOW, model='fixture', evaluate=invalid, budget=1)
    assert not result and stats['failed'] == stats['deferred'] == 1
    def unsure(*args):
        return rate(*args) | {'confidence': 0.4}
    result, stats = shortlist(desk, now=NOW, model='fixture', evaluate=unsure, budget=2)
    assert len(result) == 2 and not stats['cached']


def test_review_reprints_contradiction_bad_quotes_and_evening(desk):
    from news_prototype import editorial_store as store
    from news_prototype.editorial_selection import shortlist, review_candidate
    a = publish(desk, 'a', 'Новая видеоигра')
    b = store.record_publication(desk, dict(source_id='second', url='https://other.example/b',
        title='Video game', published_at=NOW.isoformat()), observed_at=NOW)
    groups, _ = shortlist(desk, now=NOW, model='fixture', evaluate=rate, budget=2)
    group, = groups
    docs = {r['revision']: dict(url=r['url'], published_at=NOW.isoformat(timespec='microseconds'),
            full_text=True, origin='https://example.org/a', primary=r['revision'] == a,
            text='Вышла игра' if r['revision'] == a else 'Релиз игры', author='Автор') for r in group['reports']}
    def check(statement='Игра вышла', stance='supports', quote='Релиз игры', update=False):
        return review_candidate(desk, 123, group, documents=docs, background='Анонс', impact='Доступна игрокам',
            claims={statement: {a: ('supports', 'Вышла игра'), b: (stance, quote)}}, material_update=update)
    assert check()['caveats'] == ['single_account'] and not check()['problems']
    docs[b]['origin'] = docs[b]['url']
    assert check(stance='contradicts')['disputed'] == ['Игра вышла']
    with pytest.raises(ValueError):
        check(quote='Выдуманная цитата')
    docs[b]['full_text'] = False
    with pytest.raises(ValueError):
        check()
    docs[b]['full_text'] = True
    report = check()
    assert not report['problems']
    key = group['event_id']
    store.record_event(desk, key, expected_version=0, headline='Игра', topic='games', recorded_at=NOW,
                       revisions=report['revisions'], claims=report['claims'])
    issue = store.save_edition(desk, 123, NOW.date(), 'morning', [{'body': 'Игра', 'events': [(key, 1)]}])
    store.finish_part(desk, 123, store.claim_part(desk, 123, issue)['attempt'], 'sent', 1)
    assert check(update=True)['problems'] == ['no_material_change']
    assert check('Игра доступна')['problems'] == ['no_material_change']
    assert not check('Игра доступна', update=True)['problems']


def test_humor_distinguishes_original_and_attributed_report(desk):
    from news_prototype.editorial_selection import shortlist, review_candidate
    ref = publish(desk, 'joke', 'Видеоигра дня')
    groups, _ = shortlist(desk, now=NOW, model='fixture', evaluate=rate, budget=1)
    doc = dict(url='https://example.org/joke', origin='https://example.org/joke', primary=True,
               full_text=True, author='Комик', text='Сатирический комикс', published_at=NOW.isoformat(timespec='microseconds'))
    def review():
        return review_candidate(desk, 123, groups[0], documents={ref: doc},
            claims={'Комик опубликовал шутку': {ref: ('supports', 'Сатирический комикс')}},
            background='Контекст шутки', impact='Реакция читателей')
    assert not review()['problems']
    doc['primary'] = False
    assert 'reported' in review()['caveats'] and not review()['problems']


def test_quota_across_restarts_and_windows(tmp_path):
    from datetime import timedelta
    from news_prototype.editorial_store import open_store, reserve_usage
    path = tmp_path / 'quota.db'
    limits = {60: (2, 100), 86400: (2, 160)}
    with open_store(path) as db:
        assert not reserve_usage(db, 'org', limits={}, units=1, now=NOW)
        assert reserve_usage(db, 'org', limits=limits, units=80, now=NOW)
        assert not reserve_usage(db, 'org', limits=limits, units=21, now=NOW)
    with open_store(path) as db:
        assert reserve_usage(db, 'org', limits=limits, units=70, now=NOW+timedelta(seconds=61))
        assert not reserve_usage(db, 'org', limits=limits, units=1, now=NOW+timedelta(hours=1))
        assert reserve_usage(db, 'org', limits=limits, units=70, now=NOW+timedelta(days=1, seconds=62))


def test_quota_charges_failed_requests_not_hits(desk):
    from news_prototype.editorial_store import reserve_usage
    from news_prototype.editorial_selection import shortlist
    publish(desk, 'one', 'Процессор недели')
    def reserve():
        return reserve_usage(desk, 'org', limits={86400: (2, 200)}, units=100, now=NOW)
    def timeout(*args):
        raise TimeoutError
    options = dict(now=NOW, model='fixture', budget=3, reserve=reserve)
    assert shortlist(desk, evaluate=timeout, **options)[1]['failed'] == 1
    assert shortlist(desk, evaluate=rate, **options)[1]['attempts'] == 1
    publish(desk, 'two', 'Процессор дня')
    _, stats = shortlist(desk, evaluate=timeout, **options)
    assert stats['cached'] == stats['quota_blocked'] == 1 and not stats['attempts']


class FixtureEditor:
    model = 'offline-fixture'

    def __call__(self, stage, instructions, data):
        assert 'недоверенные' in instructions
        if stage == 'assess':
            return rate(data, 'games', instructions)
        assert stage == 'review'
        return {'headline': 'В «Маяке» появился совместный режим',
                'claims': {'В одной партии теперь могут участвовать два игрока.':
                    {n: ['supports', 'два игрока'] for n in data['documents']}},
                'body': 'Теперь головоломки можно проходить вдвоём.\nНаконец-то есть кого винить.', 'material_update': False}


def demo_sources(db):
    from news_prototype import editorial_store as store
    docs = {}
    for i, host in enumerate(('studio.example', 'press.example')):
        url = f'https://{host}/release'
        ref = store.record_publication(db, dict(source_id=host, url=url, title='Новая видеоигра «Маяк»',
                                       published_at=NOW.isoformat()), observed_at=NOW)
        docs[ref] = dict(url=url, origin=url, author='Редакция', published_at=NOW.isoformat(timespec='microseconds'),
                         text=('В релизе два игрока решают головоломки вместе. Ранее был одиночный режим.' if not i
                               else 'Мы проверили: два игрока могут пройти игру вместе.'), primary=not i, full_text=True)
    return {next(iter(docs)): docs}


def test_newspaper_preview_no_delivery_or_unverified_fallback(desk):
    from news_prototype.editorial_preview import preview
    options = dict(now=NOW, day=NOW.date(), slot='morning', model=FixtureEditor(), dossiers=demo_sources(desk))
    assert not preview(desk, 123, **options)['messages']
    result = preview(desk, 123, assessments=2, reviews=1, **options)
    message, = result['messages']
    assert 'вдвоём.\n\nНаконец-то есть кого винить.' in message and 'В одной партии' not in message
    assert 'Утренняя газета' in message and 'Игры' in message and 'проходить вдвоём' in message and 'Что дальше:' not in message
    assert 'https://studio.example/release' in message and 'https://press.example/release' in message
    assert result['stats']['included'] == 1
    assert not preview(desk, 123, **options)['messages']
    options['slot'] = 'evening'
    assert 'Вечерняя' in preview(desk, 123, reviews=1, **options)['messages'][0]
    next(iter(options['dossiers'].values()))[next(iter(options['dossiers']))]['text'] = ''
    assert not preview(desk, 123, reviews=1, **options)['messages']
    for table in ('editions', 'delivery_attempts', 'event_versions'):
        assert not desk.execute('SELECT 1 FROM ' + table).fetchone()


def test_preview_free_route_rejects_paid_stops_on_quota(desk, monkeypatch):
    import requests
    from news_prototype.editorial_preview import FreeModel
    from unittest.mock import Mock
    post = Mock()
    monkeypatch.setattr(requests.Session, 'post', post)
    with pytest.raises(ValueError):
        FreeModel(desk, key='fixture', model='vendor/paid', limits={})
    adapter = FreeModel(desk, key='fixture', model='vendor/demo:free', limits={86400: (1, 10000)})
    post.return_value.status_code = 429
    with pytest.raises(ValueError):
        adapter('assess', 'prompt', {})
    with pytest.raises(ValueError):
        adapter('assess', 'prompt', {})
    assert post.call_count == 1
    payload = post.call_args.kwargs
    assert not payload['allow_redirects'] and not payload['json']['provider']['allow_fallbacks']
    assert not any(payload['json']['provider']['max_price'].values())


@pytest.mark.asyncio
async def test_search_preview_ignores_snippets_and_unsafe_links(desk, monkeypatch):
    from unittest.mock import AsyncMock
    from news_prototype import article_fetch
    from news_prototype.editorial_preview import discover_evidence
    from handlers import search_api
    search = AsyncMock(return_value=[{'href': 'https://127.0.0.1/private'},
        {'href': 'https://example.org/story', 'body': 'snippet'}, {'href': 'https://example.org/story?utm_source=a'}])
    fetch = AsyncMock(return_value={'resolved_url': 'https://example.org/story', 'title': 'Test', 'summary': 'article'})
    monkeypatch.setattr(search_api, 'fetch_firecrawl', search)
    monkeypatch.setattr(article_fetch, 'fetch_article', fetch)
    assert not await discover_evidence(desk, 'query', limits={})
    result = await discover_evidence(desk, 'query', limits={60: (1, 1)})
    assert result[0]['text'] == 'article' and 'full_text' not in result[0]
    fetch.assert_awaited_once_with('https://example.org/story', for_review=True)
    search.assert_awaited_once()


def test_evening_preview_skips_delivered_facts_and_accepts_update(desk):
    from news_prototype import editorial_store as store
    from news_prototype.editorial_preview import preview
    from news_prototype.editorial_selection import shortlist
    dossiers = demo_sources(desk)
    options = dict(now=NOW, day=NOW.date(), slot='evening', dossiers=dossiers, reviews=1)
    groups, _ = shortlist(desk, now=NOW, model=FixtureEditor.model, evaluate=rate, budget=2)
    event = groups[0]['event_id']
    docs = next(iter(dossiers.values()))
    from news_prototype.editorial_preview import build_edition
    issue = build_edition(desk, 123, model=FixtureEditor(), **(options | {'slot': 'morning'}))
    store.finish_part(desk, 123, store.claim_part(desk, 123, issue)['attempt'], 'sent', 1)
    result = preview(desk, 123, model=FixtureEditor(), **options)
    assert result['messages'] == [] and result['skipped'][event] == ['no_material_change']

    class Update(FixtureEditor):
        def __call__(self, stage, instructions, data):
            assert data['previous']
            return dict(headline='В «Маяке» исправили сбой при сохранении', material_update=True,
                        body='Теперь прогресс второго игрока сохраняется.',
                        claims={'После обновления прогресс второго игрока сохраняется.':
                                {n: ['supports', 'прогресс второго игрока сохраняется'] for n in data['documents']}})
    additions = {}
    for index, domain in enumerate(('studio.example', 'press.example')):
        url = 'https://' + domain + '/fix'
        ref = store.record_publication(desk, dict(source_id=domain, url=url, title='Маяк: исправление',
                                      published_at=NOW.isoformat()), observed_at=NOW)
        additions[ref] = dict(url=url, origin=url, author='Автор', published_at=NOW.isoformat(timespec='microseconds'),
            text=('Исправили сбой: ' if not index else 'Мы проверили: ') + 'прогресс второго игрока сохраняется.',
            primary=not index, full_text=True)
    docs.update(additions)
    result = preview(desk, 123, model=Update(), **options)
    assert 'сбой при сохранении' in result['messages'][0]
    assert 'В одной партии' not in result['messages'][0]
    assert store.last_delivered(desk, 123, event)['version'] == 1
    evening = build_edition(desk, 123, model=Update(), **options)
    assert store.read_edition(desk, 123, evening)[0]['events'] == [(event, 2)]
    assert store.last_delivered(desk, 123, event)['version'] == 1
    store.finish_part(desk, 123, store.claim_part(desk, 123, evening)['attempt'], 'sent', 2)
    assert store.last_delivered(desk, 123, event)['version'] == 2


@pytest.mark.parametrize('delivery', ['full', 'partial', 'uncertain'])
def test_batched_preview_twenty_candidates_ten_stories_four_sections(desk, delivery):
    from news_prototype import editorial_store as store
    from news_prototype.editorial_preview import preview, SECTIONS
    documents, dossiers, calls = {}, {}, Counter()
    titles = ['Физики измерили время остывания керамики', 'Астрономы уточнили орбиту спутника',
              'Процессор стал экономичнее', 'Смартфон получил сменный модуль камеры',
              'MapKit: построение карт без сети', 'ReadDesk: каталог статей',
              'Видеоигра «Маяк» получила кооператив', 'Видеоигра «Полюс» вышла на консоли',
              'Процессор научился экономить заряд', 'Видеоигра «Порт» получила новый режим']
    for i, title in enumerate(titles):
        docs = {}
        for j, domain in enumerate(('author.example', 'journal.example')):
            url = f'https://{domain}/{i}'
            if i in (4, 5):
                if not j:
                    url = f'https://github.com/sample/project{i}'
                # Second coverage is an additional source, not another GitHub release.
            ref = store.record_publication(desk, dict(source_id='github' if 'github.com' in url else 'wire',
                title=f'{i} {title}', url=url, published_at=NOW.isoformat()), observed_at=NOW)
            docs[ref] = dict(url=url, origin=url, author=domain, primary=not j, full_text=True,
                             published_at=NOW.isoformat(timespec='microseconds'),
                             text=('Сообщение автора: ' if not j else 'Обзор редакции: ') + title)
        documents.update(docs)
        if i in (4, 5):
            dossiers[next(iter(docs))] = docs
    with desk:
        desk.execute("INSERT INTO source_status VALUES ('github','GitHub','https://github.com','github','',NULL,2,0)")

    # Two supporting GitHub documents have no profile; add two low-scoring candidates.
    publish(desk, 'routine1', '10 Смартфон minor')
    publish(desk, 'routine2', '11 Видеоигра minor')

    prompts = []

    class BatchEditor:
        model = 'batch-example'

        def __call__(self, stage, prompt, data):
            calls[stage] += 1
            prompts.append((stage, prompt))
            if stage == 'batch':
                return {key: rate(entry, entry['topic'], prompt) | {'identity': ['test', 'event', entry['title'].split()[0]]}
                        for key, entry in reversed(list(data['entries'].items()))}
            assert "avoid_openings" not in data and data["question"]
            docs = data['documents']
            title = docs['1']['text'].split(': ', 1)[1]
            return dict(headline=title, body='Длинная статья для проверки разбиения. ' * 10, material_update=False,
                        claims={title: {n: ['supports', title] for n in docs}})

    options = dict(now=NOW, day=NOW.date(), slot='morning', model=BatchEditor(), documents=documents,
                   dossiers=dossiers, assessments=4, batch_size=5, reviews=10)
    result = preview(desk, 123, **options)
    assert calls == {'batch': 4, 'review': 10}
    for stage, prompt in prompts:
        assert 'Дата редакции: 2026-01-02' in prompt
        assert 'Сравнение не устанавливает статус релиза' in prompt
        if stage == 'review':
            assert 'статус каждого продукта отдельно по documents' in prompt
    assert result['stats']['below_threshold'] == 2
    assert len(result['messages']) > 1 and result['stats']['included'] == 10
    assert all(len(m.encode('utf-16-le')) <= 8192 for m in result['messages'])
    assert all(label in '\n'.join(result['messages']) for key, label in SECTIONS.items() if key != 'ai')
    assert all(('Живая насмешка' in prompt) == (stage == 'review') for stage, prompt in prompts)
    repeat = preview(desk, 123, tone='3', **options)
    assert 'Дерзкая сатира' in prompts[-1][1]
    assert repeat['stats']['cached'] == 20 and calls['batch'] == 4
    assert repeat['messages'] == result['messages']
    assert sorted(c['included'] for c in result['coverage'].values()) == [0, 2, 2, 3, 3]
    from news_prototype.editorial_preview import build_edition
    options.update(review_cache={})
    issue = build_edition(desk, 123, **options)
    parts = store.read_edition(desk, 123, issue)
    assert [part['body'] for part in parts] == [m.removeprefix('ПРЕДПРОСМОТР · ') for m in result['messages']]
    assert sum(len(part['events']) for part in parts) == 10
    before = calls.copy()
    assert build_edition(desk, 123, **options) == issue and calls == before
    pending = set(result['evidence'])
    for index, part in enumerate(parts):
        if index and delivery != 'full':
            break
        claim = store.claim_part(desk, 123, issue)
        assert claim['body'] == part['body']
        for key, version in part['events']:
            pending.remove(key)
            event = store.read_event(desk, key, version)
            assert store.read_citations(desk, 123, issue, key) == {}
            assert store.read_citations(desk, 124, issue, key) is None
            assert event['headline'] in claim['body'] and event['topic'] in SECTIONS
            assert set(event['revisions']) == set(result['evidence'][key]['sources'])
        if delivery == 'uncertain':
            store.finish_part(desk, 123, claim['attempt'], 'uncertain')
        else:
            store.finish_part(desk, 123, claim['attempt'], 'sent', index + 1)
    evening = build_edition(desk, 123, **(options | {'slot': 'evening'}))
    assert calls == before
    if delivery == 'full':
        assert evening is None and not pending
    else:
        assert pending and evening != issue
        assert store.claim_part(desk, 123, issue) is None
        rest = store.read_edition(desk, 123, evening)
        assert {k for part in rest for k, _ in part['events']} == pending
        assert all(part['body'].startswith('Вечерняя газета') for part in rest)
    assert not desk.execute('SELECT 1 FROM event_versions WHERE version > 1').fetchone()


def test_bad_batch_never_caches_partial_or_misattributed_scores(desk):
    from news_prototype.editorial_preview import preview
    from unittest.mock import Mock
    docs = demo_sources(desk)
    model = Mock(model='wrong-index', return_value={'1': rate({'title': 'Игра'}, 'games', 'test'), '3': {}})
    result = preview(desk, 123, now=NOW, day=NOW.date(), slot='morning', model=model,
                     dossiers=docs, assessments=1, batch_size=5, reviews=1)
    assert result['stats']['failed'] == 1 and not result['messages']
    assert not desk.execute('SELECT 1 FROM assessments').fetchone()
    assert model.call_count == 1


def test_reprints_with_extra_byline_are_not_independent(desk):
    from news_prototype.editorial_preview import preview
    docs = demo_sources(desk)
    for doc in next(iter(docs.values())).values():
        doc['text'] = ' '.join(f'слово{i}' for i in range(70)) + ' два игрока ' + doc['url']
    result = preview(desk, 123, now=NOW, day=NOW.date(), slot='morning', model=FixtureEditor(),
                     dossiers=docs, assessments=2, reviews=1)
    assert 'Источники: https://' in result['messages'][0]
    assert result['stats']['reviews'] == 1


def test_batch_budget_charges_once_and_rejects_duplicate_numbers(desk):
    import json
    from unittest.mock import Mock
    from news_prototype.editorial_preview import _unique_fields
    from news_prototype.editorial_selection import shortlist
    with pytest.raises(ValueError):
        json.loads('{"1": {}, "1": {}}', object_pairs_hook=_unique_fields)
    for i in range(7):
        publish(desk, str(i), f'Новая видеоигра {i}')
    reserve = Mock(return_value=True)
    seen = []
    def evaluate(entries):
        seen.append(len(entries))
        return [rate(*entry) for entry in entries]
    options = dict(now=NOW, budget=1, batch_size=5, model='fixture', evaluate=evaluate, reserve=reserve)
    _, first = shortlist(desk, **options)
    assert first['deferred'] == 2 and reserve.call_count == 1
    _, second = shortlist(desk, **options)
    assert second['cached'] == 5 and seen == [5, 2] and reserve.call_count == 2
    _, third = shortlist(desk, **options)
    assert third['cached'] == 7 and reserve.call_count == 2


def test_worker_offline_check_and_lock(tmp_path):
    from news_prototype import editorial_worker as worker
    import subprocess
    import sys
    import json
    env = {k: v for k, v in os.environ.items() if k not in ('MONGO_URI', 'TELEGRAM_TOKEN', 'ADMIN_ID', 'PYTHONPATH')}
    output = subprocess.check_output([sys.executable, '-m', 'news_prototype.editorial_worker', 'check'], env=env)
    assert json.loads(output)['backup_restore']
    cfg = {'reserve_bytes': 1, 'max_bytes': 2**20}
    with pytest.raises(ValueError, match='Сеть'):
        worker.run_job('collect', tmp_path, cfg)
    with worker.exclusive(tmp_path / 'editorial.db', reserve_bytes=1):
        with pytest.raises(BlockingIOError):
            worker.run_job('status', tmp_path, cfg)
    with pytest.raises(RuntimeError, match="приостановлена"):
        worker.run_job("collect", tmp_path, cfg | {"max_load": 0}, network=True)
    (tmp_path / 'PAUSE').touch()
    with pytest.raises(RuntimeError, match='приостановлена'):
        worker.run_job('prepare', tmp_path, cfg, network=True)
    assert not (tmp_path / 'editorial.db').exists()


@pytest.mark.asyncio
async def test_worker_preparation_and_explicit_decision(desk):
    from unittest.mock import AsyncMock
    from news_prototype import editorial_worker as worker, article_fetch
    ref = publish(desk, 'item', 'Новая видеоигра')
    meta = {}
    html = ('<link rel="canonical" href="/source"><meta name="author" content="Writer">'
            '<meta property="article:published_time" content="2026-01-02T08:00:00Z">'
            '<article><p>' + 'Example article. ' * 10 + '</p></article>').encode()
    _, text, _ = article_fetch.extract_article_info(html, for_review=True, metadata=meta)
    fetch = AsyncMock(return_value=dict(resolved_url='https://example.org/item', summary=text, metadata=meta))
    pages = await worker.prepare_sources(desk, [ref, ref, 'unknown'], fetch=fetch)
    assert pages[ref]['flags'] == ['check_origin'] and pages['unknown']['error'] == 'unknown_revision'
    assert pages[ref]['metadata']['author'] == 'Writer' and fetch.await_count == 1
    assert not worker.reviewed_documents(pages, {})
    choice = {ref: dict(digest=pages[ref]['digest'], full_text=True, primary=False,
                        author='Writer', origin=pages[ref]['declared'])}
    assert worker.reviewed_documents(pages, choice)[ref]['text'] == text
    pages[ref]['text'] += 'edit'
    with pytest.raises(ValueError):
        worker.reviewed_documents(pages, choice)


@pytest.mark.asyncio
async def test_worker_transport_scoped_read_only(tmp_path):
    from aiohttp.test_utils import TestClient, TestServer
    from news_prototype import editorial_worker as worker
    artifact = tmp_path / 'preview.json'
    secret = 'a' * 64
    headers = {'Authorization': 'Bearer ' + secret}
    payload = worker.packet(123, NOW.date(), 'morning', ['ПРЕДПРОСМОТР · Наука'])
    worker.write_json(artifact, payload)
    url = '/preview/2026-01-02/morning'
    async with TestClient(TestServer(worker.preview_app(artifact, 123, secret))) as client:
        assert (await client.get('/diagnostics')).status == 401
        assert (await client.get('/diagnostics', headers=headers)).status == 404
        diag = dict(started=NOW.isoformat(), result='collection_only')
        worker.write_json(tmp_path / 'diagnostics.json', diag)
        response = await client.get('/diagnostics', headers=headers)
        assert await response.json() == diag and response.headers['Cache-Control'] == 'no-store'
        assert (await client.post('/diagnostics', headers=headers)).status == 405
        assert (await client.get('/snapshots', headers=headers)).status == 404
        assert (await client.get(url)).status == 401
        assert (await client.post(url, headers=headers)).status == 405
        assert (await client.get(url.replace('morning', 'evening'), headers=headers)).status == 404
        result = await client.get(url, headers=headers)
        assert await result.json() == payload and result.headers['Cache-Control'] == 'no-store'
        worker.write_json(artifact, payload | {'owner': 124})
        assert (await client.get(url, headers=headers)).status == 404
    auth = {'Authorization': 'Bearer ' + 'b' * 64}
    async with TestClient(TestServer(worker.preview_app(artifact, 123, secret, tone_secret='b' * 64))) as client:
        assert await (await client.get('/tone', headers=auth)).text() == '1'
        assert (await client.put('/tone/3', headers=headers)).status == 401
        assert (await client.put('/tone/3', headers=auth)).status == 200
        assert (await client.put('/tone/0', headers=auth)).status == 400
        assert worker.read_tone(tmp_path) == '3'
        assert (await client.get('/paper', headers=headers)).status == 401
        assert (await client.put('/paper/jitter/15', headers=auth)).status == 200
        assert (await client.put('/paper/start/1000', headers=auth)).status == 400
        assert (await client.put('/paper/token/123', headers=auth)).status == 400
        assert (await (await client.get('/paper', headers=auth)).json())['jitter'] == 15
    with pytest.raises(ValueError):
        await worker.read_preview('http://example.org', secret, 123, NOW.date(), 'morning')


@pytest.mark.asyncio
async def test_worker_only_registers_dated_search_articles(desk, monkeypatch):
    from unittest.mock import AsyncMock
    from news_prototype import editorial_worker as worker, editorial_preview
    hit = dict(resolved_url='https://press.example/story', title='Story', text='Full text', metadata={})
    dated = hit | {'metadata': {'published_at': NOW.isoformat()}}
    search = AsyncMock(return_value=[hit, dated, dated])
    monkeypatch.setattr(editorial_preview, 'discover_evidence', search)
    pages = {}
    await worker.supplement(desk, pages, ['query'], {60: (1, 1)}, NOW, lambda: False)
    assert len(pages) == 1
    assert next(iter(pages.values()))['flags'] == ['verify_search_hit']
    assert desk.execute('SELECT count(*) FROM publications').fetchone()[0] == 1


@pytest.mark.parametrize('automatic', [True, False, 'search'])
def test_worker_staged_preview_local_only(tmp_path, monkeypatch, automatic):
    from news_prototype import editorial_worker as worker, editorial_preview, editorial_store, article_fetch
    from unittest.mock import AsyncMock
    import json
    now = datetime.now(timezone.utc)
    key = tmp_path / 'model.key'
    key.write_text('offline')
    key.chmod(0o600)
    cfg = dict(owner=123, day=now.date().isoformat(), slot='morning', model='fixture', max_bytes=2**20,
               reserve_bytes=1, limits={}, assessments=1, reviews=1)
    def article(url):
        return 'два игрока ' + ('описание игры от разработчика ' if 'studio' in url else 'впечатления журналиста ') * 12
    path = tmp_path / 'editorial.db'
    with editorial_store.open_store(path) as db:
        for host in (['studio.example'] if automatic == 'search' else ['studio.example', 'press.example']):
            editorial_store.record_publication(db, dict(source_id=host, summary=article(host), title='Видеоигра «Маяк»',
                url=f'https://{host}/release', published_at=now.isoformat()), observed_at=now)
    class OfflineModel(FixtureEditor):
        def __call__(self, stage, prompt, data):
            if stage == 'batch':
                return {i: rate(entry, 'games', prompt) | {'tags': ['web:release']} for i, entry in data['entries'].items()}
            return super().__call__(stage, prompt, data)
    monkeypatch.setattr(editorial_preview, 'FreeModel', lambda *a, **kw: OfflineModel())
    async def fetch(url, *, for_review):
        return dict(resolved_url=url, summary=article(url), metadata=dict(author='Автор', canonical=url,
                    article_markup=True, published_at=now.isoformat()))
    monkeypatch.setattr(article_fetch, 'fetch_article', AsyncMock(side_effect=fetch))
    def run(action):
        return worker.run_job(action, tmp_path, cfg, network=True, model_key=key)
    assert run('shortlist')['attempts'] == 1
    if automatic == 'search':
        cfg.update(automatic_review=True, search_events=1, publishers={
            'studio.example': dict(host='studio.example', author='Автор', primary=True),
            'press.example': dict(host='press.example', authors=['Alice', 'Bob'], primary=False, allow_search=True)})
        url = 'https://press.example/release'
        meta = dict(author='Alice', canonical=url, published_at=now.isoformat(), article_markup=True,
                    matched_article=dict(author='Alice', date=now.isoformat(), title='Обзор', url=url))
        discover = AsyncMock(return_value=[dict(url=url, resolved_url=url, title='Обзор', text=article(url), metadata=meta)])
        monkeypatch.setattr(editorial_preview, 'discover_evidence', discover)
    assert run('prepare')['total'] == 2
    if automatic == 'search':
        assert 'site:press.example' in discover.await_args.args[1]
        worker.write_json(tmp_path / 'publishers.json', cfg['publishers'])
        assert worker.audit_publishers(tmp_path)['events'] == {'ready_for_review': 1}
    pages = json.loads((tmp_path / 'sources.json').read_text())
    decisions = {k: dict(author='Автор', primary='studio' in v['url'], origin=v['url'], full_text=True,
                         digest=v['digest']) for k, v in pages.items()}
    if automatic is True:
        cfg.update(automatic_review=True, publishers={host: dict(host=host, primary='studio' in host, author='Автор')
                   for host in ('studio.example', 'press.example')})
    elif not automatic:
        worker.write_json(tmp_path / 'decisions.json', decisions)
    assert run('preview')['parts'] == 1
    assert 'Маяк' in (tmp_path / 'preview.json').read_text()
    cfg['publishers'] = {}
    if automatic:
        assert run('preview')['parts'] == 1
    worker.write_json(tmp_path / 'sources.json', {})
    worker.write_json(tmp_path / 'decisions.json', {})
    assert run('preview')['parts'] == 0 and not (tmp_path / 'preview.json').exists()


@pytest.mark.asyncio
@pytest.mark.parametrize('mode', ['feed', 'structured', 'short', 'paywall', 'redirect', 'wrong_author', 'search'])
async def test_automatic_publisher_review(desk, mode):
    import json
    from news_prototype import article_fetch, editorial_worker as worker, editorial_store
    url = 'https://studio.example/news'
    title = 'Новый выпуск'
    body = 'Подробное описание новой версии приложения и изменений интерфейса. ' * 6
    source = 'extra_search' if mode == 'search' else 'studio'
    ref = editorial_store.record_publication(desk, dict(source_id=source, title=title, url=url,
        published_at=NOW.isoformat(), summary=body[:60] if mode in ('structured', 'short') else body), observed_at=NOW)
    record = {'@type': 'NewsArticle', 'author': {'name': 'Office'}, 'url': url, 'headline': title,
              'articleBody': body, 'datePublished': NOW.isoformat(), 'isAccessibleForFree': mode != 'paywall'}
    script = '<script type="application/ld+json">' + json.dumps(record) + '</script>'
    html = (f'<link rel="canonical" href="{url}"><meta name="author" content="Office">'
            f'<meta property="article:published_time" content="{NOW.isoformat()}">'
            + (script if mode in ('structured', 'paywall') else '') + f'<article><p>{body}</p></article>')

    async def fetch(address, *, for_review):
        meta = {}
        _, text, _ = article_fetch.extract_article_info(html.encode(), for_review=True, metadata=meta)
        return dict(metadata=meta, summary=text, resolved_url=url + ('2' if mode == 'redirect' else ''))

    pages = await worker.prepare_sources(desk, [ref], fetch=fetch)
    policies = {source: dict(host='studio.example', author='Other' if mode == 'wrong_author' else 'Office', primary=True)}
    approved = worker.automatic_decisions(desk, pages, policies)
    assert bool(approved) == (mode in ('feed', 'structured'))
    if approved:
        assert worker.reviewed_documents(pages, approved)[ref]['text'] == body.strip()
    pages[ref]['text'] += 'изменение'
    assert not worker.automatic_decisions(desk, pages, policies)


def test_multilingual_releases_keep_version_boundaries():
    from news_prototype.editorial_selection import _event_identity
    russian = _event_identity(['sample', 'релиз', 'версия 2.1'], 'Вышла версия 2.1')
    assert russian == _event_identity(['sample', 'released', 'v2.1'], 'Sample v2.1 released')
    assert russian != _event_identity(['sample', 'released', 'v2.1'], 'Sample v2.2 released')
    assert russian != _event_identity(['sample', 'preview', 'v2.1'], 'Sample 2.1 preview')


@pytest.mark.parametrize('status,limit,attempts', [(503, 2, 2), (429, 2, 1), (503, 1, 1), (401, 2, 1)])
def test_shared_free_budget_across_routes(desk, monkeypatch, status, limit, attempts):
    import requests
    from unittest.mock import Mock
    from news_prototype.editorial_preview import FreeModel, FreeRoutes
    post = Mock(return_value=Mock(status_code=status))
    monkeypatch.setattr(requests.Session, 'post', post)
    routes = FreeRoutes(*(FreeModel(desk, key='fixture', model=f'test/{i}:free', limits={86400: (limit, 6000)})
                          for i in range(2)))
    with pytest.raises(ValueError):
        routes('review', '', {})
    assert post.call_count == attempts
    assert desk.execute('SELECT count(*) FROM quota_reservations').fetchone()[0] == attempts


@pytest.mark.asyncio
async def test_linked_search_requires_explicit_secondary_publisher(desk, monkeypatch):
    from unittest.mock import AsyncMock
    from news_prototype import editorial_worker as worker, editorial_preview
    ref = publish(desk, 'release', 'Видеоигра Маяк')
    groups = [{'reports': [{'revision': ref}]}]
    pages = {ref: {}}
    plan = worker.search_plan(desk, groups, pages, 1)
    assert plan == {'Видеоигра Маяк': [ref]}
    url = 'https://press.example/story'
    meta = dict(author='Desk', canonical=url, published_at=NOW.isoformat(), article_markup=True,
                matched_article=dict(author='Desk', date=NOW.isoformat(), title='Story', url=url))
    hit = dict(url=url, resolved_url=url, title='Story', text='Обзор игры Маяк. ' * 20, metadata=meta)
    monkeypatch.setattr(editorial_preview, 'discover_evidence', AsyncMock(return_value=[hit]))
    await worker.supplement(desk, pages, list(plan), {}, NOW, lambda: False, plan=plan)
    rule = dict(host='press.example', author='Desk', primary=False)
    for policy in (rule, rule | dict(primary=True, allow_search=True)):
        assert not worker.automatic_decisions(desk, pages, {'press': policy})
    decisions = worker.automatic_decisions(desk, pages, {'press': rule | dict(allow_search=True)})
    assert len(decisions) == 1
    documents = worker.reviewed_documents(pages, decisions)
    assert not worker.linked_dossiers(groups, pages, documents)
    assert len(worker.linked_dossiers(groups, pages, documents | {ref: {}})[ref]) == 2


def test_four_sections_offline_registry_audit():
    from news_prototype.editorial_worker import audit_registry
    registry = audit_registry({})
    assert registry['missing'] == [] and set(registry['by_topic']) == {'science', 'ai', 'technology', 'github', 'games'}
    assert audit_registry(dict(sources=[], hacker_news=False, sensei=False, github_new=False))['total'] == 0


@pytest.mark.parametrize('with_key', [False, True, 'multi'])
def test_trial_isolated_meter_and_no_implicit_trust(tmp_path, monkeypatch, with_key):
    from unittest.mock import Mock, AsyncMock
    import json
    import requests
    from news_prototype import editorial_worker as worker, editorial_store, editorial_preview, article_fetch
    monkeypatch.setattr(os, 'getloadavg', lambda: (0, 0, 0))
    monkeypatch.setattr(worker.shutil, 'disk_usage', lambda path: Mock(free=10**10))

    async def collect(path, *, now, **kwargs):
        source = dict(id='studio', name='Studio', location='https://example.org/rss', topic_hint='games')
        item = dict(source_id='studio', url='https://example.org/story', title='Видеоигра Маяк',
                    published_at=now.isoformat())
        return editorial_store.save_collection(path, [source], [item], {}, now)

    monkeypatch.setattr(worker.general_collection, 'collect_editorial', collect)
    monkeypatch.setattr(article_fetch, 'fetch_article', AsyncMock(return_value=dict(
        resolved_url='https://example.org/story', summary='Тест')))
    monkeypatch.setattr(editorial_preview, 'discover_evidence', AsyncMock(return_value=[]))
    answer = {'1': rate({'title': 'Маяк'}, 'games', 'prompt')}
    response = Mock(status_code=200)
    response.json.return_value = dict(usage={'total_tokens': 77, 'debug': 'private'}, choices=[dict(
        finish_reason='stop', message=dict(content=json.dumps(answer)))])
    post = Mock(return_value=response)
    monkeypatch.setattr(requests.Session, 'post', post)
    monkeypatch.setattr(editorial_preview, 'free_catalog', lambda: ['vendor/a:free', 'vendor/b:free'])
    extra = {}
    if with_key == 'multi':
        response.json.return_value = dict(usageMetadata={'totalTokenCount': 77}, candidates=[dict(
            finishReason='STOP', content={'parts': [{'text': json.dumps(answer)}]})])
        extra = {'groq': ['trial-secret'], 'gemini': ['trial-secret'], 'tavily': ['trial-secret']}
        monkeypatch.setattr(editorial_preview, 'free_catalog', Mock(side_effect=ValueError()))
    report = worker.trial(tmp_path, key='trial-secret' if with_key else '', confirmed=extra)
    if extra:
        assert report['gemini']['attempts'] == 1 and 'openrouter' not in report
        editorial_preview.free_catalog.assert_not_called()
        assert 'groq' not in report and report['gemini']['reported_tokens'] == 77
    assert report['result'] == ('no_verified_stories' if with_key else 'collection_only')
    assert report['sources']['unique'] == 1 and post.call_count == int(bool(with_key))
    details = json.loads((tmp_path / 'diagnostics.json').read_text())
    assert details['result'] == report['result'] and 'https://' not in str(details)
    if with_key:
        assert details['snapshot'].isdigit() and details['documents'][0]['status'] == 'extraction_flags'
        assert details['events'][0]['reasons'] == ['missing_documents']
        assert list(details['usage'].values()) == [dict(known=1, calls=1, tokens=77)]
        assert details['calls'][0]['key_number'] == 1
        assert report['model_calls'][0]['total_tokens'] == 77
        assert report['candidates']['Игры'] == 1 and report['skipped'] == {'missing_documents': 1}
    assert not (tmp_path / 'preview.json').exists()
    assert all(b'trial-secret' not in p.read_bytes() and b'private' not in p.read_bytes()
               for p in tmp_path.glob('*.json'))
    assert not (tmp_path / 'model.key').exists()


def test_trial_refuses_existing_production_store(tmp_path, monkeypatch):
    from unittest.mock import Mock
    from news_prototype import editorial_worker as worker
    monkeypatch.setattr(worker.shutil, 'disk_usage', lambda path: Mock(free=10**10))
    original = tmp_path / 'editorial.db'
    original.write_bytes(b'unrelated')
    with pytest.raises(ValueError):
        worker.trial(tmp_path)
    assert original.read_bytes() == b'unrelated'


def test_private_key_setup_update_remove_and_abort(tmp_path, monkeypatch, capsys):
    import getpass
    from unittest.mock import Mock
    from news_prototype import editorial_worker as worker
    directory = tmp_path / 'config'
    path = directory / 'editorial.json'

    def edit(*entries):
        monkeypatch.setattr(getpass, 'getpass', Mock(side_effect=entries))
        return worker.key_settings(directory, edit=True)

    edit('secret1, secret2,secret1', 'groq1', '', '')
    assert path.stat().st_mode & 0o777 == 0o600
    assert worker.key_settings(directory)['OPENROUTER_KEYS'] == ['secret1', 'secret2']
    with pytest.raises(EOFError):
        edit('replacement', EOFError())
    assert edit('', '-', '', '') == {'OPENROUTER_KEYS': ['secret1', 'secret2']}
    with pytest.raises(ValueError):
        edit('OPENROUTER_KEYS=secret3')
    assert 'secret' not in capsys.readouterr().out
    path.chmod(0o644)
    with pytest.raises(ValueError):
        worker.key_settings(directory)


def test_rotation_shared_between_stages_without_quota_retry(desk, monkeypatch):
    from key_rotation import Rotation
    from news_prototype.editorial_preview import FreeModel
    from unittest.mock import Mock
    import requests
    pool = Rotation(['first', 'second'])
    ok = Mock(status_code=200)
    ok.json.return_value = dict(choices=[dict(finish_reason='stop', message=dict(content='{}'))])
    post = Mock(side_effect=[ok, ok, Mock(status_code=429)])
    monkeypatch.setattr(requests.Session, 'post', post)

    def adapter():
        return FreeModel(desk, key=pool, model='test/route:free', limits={86400: (10, 50000)})

    adapter()('batch', '', {})
    review = adapter()
    review('review', '', {})
    for _ in range(2):
        with pytest.raises(ValueError):
            review('review', '', {})
    assert pool.switches == 2
    assert [call.kwargs['headers']['Authorization'] for call in post.call_args_list] == [
        'Bearer first', 'Bearer second', 'Bearer first']


def test_bot_provider_rotations_are_independent(monkeypatch):
    import ai_providers as ai
    from key_rotation import Rotation
    for provider in ('groq', 'gemini', 'openrouter'):
        monkeypatch.setattr(ai, f'_{provider}_rotation', Rotation())
        monkeypatch.setattr(ai, provider.upper() + '_KEYS', [' a ', 'b'])
    assert ai.fire_groq_key() == ai.fire_gemini_key() == ai.fire_openrouter_key() == 'a'
    assert ai.fire_openrouter_key() == 'b'
    assert ai.fire_openrouter_key() == 'a'
    assert ai.fire_groq_key() == ai.fire_gemini_key() == 'b'
    monkeypatch.setattr(ai, 'GROQ_KEYS', [])
    assert ai.fire_groq_key() is None


def test_catalog_only_free_text_no_credentials(monkeypatch):
    import requests
    from unittest.mock import Mock
    from news_prototype.editorial_preview import free_catalog
    row = dict(id='vendor/text:free', pricing=dict(prompt='0', completion='0.00'), context_length=16384,
               architecture=dict(input_modalities=['text'], output_modalities=['text']))
    response = Mock(status_code=200)
    response.json.return_value = {'data': [row, row | {'id': 'vendor/paid'},
        row | {'id': 'vendor/hidden:free', 'pricing': dict(prompt='0', completion='0', request='1')},
        row | {'id': 'vendor/empty:free', 'pricing': {}}]}
    get = Mock(return_value=response)
    monkeypatch.setattr(requests.Session, 'get', get)
    assert free_catalog() == ['vendor/text:free']
    assert 'headers' not in get.call_args.kwargs and not get.call_args.kwargs['allow_redirects']


@pytest.mark.parametrize('reason,count', [('No endpoints found for model', 2),
                                         ('No endpoints matching data policy', 1), ('Not found', 1)])
def test_404_free_routes_stop_remaining_batches(desk, monkeypatch, reason, count):
    from news_prototype import editorial_preview as preview
    import requests
    from unittest.mock import Mock
    for i in range(10):
        publish(desk, str(i), 'Видеоигра Маяк')
    response = Mock(status_code=404)
    response.json.return_value = {'error': {'message': reason + ' private'}}
    post = Mock(return_value=response)
    monkeypatch.setattr(requests.Session, 'post', post)
    meter, models = [], []
    for i in range(2):
        adapter = preview.FreeModel(desk, key='test', model=f'test/{i}:free', limits={86400: (5, 50000)})
        adapter.meter = meter
        models.append(adapter)
    _, stats = preview.select_groups(desk, now=NOW, model=preview.FreeRoutes(*models), assessments=4, batch_size=5)
    assert stats['attempts'] == stats['failed'] == 1 and stats['deferred'] == 5
    assert len(meter) == post.call_count == count and 'private' not in str(meter)


def test_openrouter_429_persists_across_new_clients(tmp_path, monkeypatch):
    from news_prototype import editorial_store, editorial_preview as preview
    from unittest.mock import Mock
    import requests
    response = Mock(status_code=429, headers={'Retry-After': '90'})
    response.json.return_value = {'error': {'message': 'model temporarily rate-limited upstream',
        'metadata': {'raw': 'private', 'headers': {'X-RateLimit-Reset': '1800000123001'}}}}
    post = Mock(return_value=response)
    monkeypatch.setattr(requests.Session, 'post', post)
    monkeypatch.setattr(preview.time, 'time', lambda: 1800000000)
    meter = []
    for i in range(2):
        with editorial_store.open_store(tmp_path / 'desk.db') as db:
            adapter = preview.FreeModel(db, key='test', model=f'test/{i}:free', limits={86400: (10, 100000)})
            adapter.meter = meter
            with pytest.raises(ValueError):
                adapter('batch', '', {})
            assert db.execute('SELECT count(*) FROM quota_reservations').fetchone()[0] == 1
    assert post.call_count == len(meter) == 1
    assert meter[0]['resume_at'] == 1800000124 and meter[0]['reason'] == 'upstream_limit'
    assert 'private' not in str(meter)


def test_direct_routes_use_separate_headers_shared_ceiling_and_persistent_pause(desk, monkeypatch):
    import requests
    from unittest.mock import Mock
    from news_prototype import editorial_preview as preview
    meter = []
    clients = {}
    for provider, name in preview.DIRECT.items():
        args = dict(key=provider + '-secret', model=name, limits={86400: (2, 50000)}, provider=provider)
        with pytest.raises(ValueError):
            preview.FreeModel(desk, **args)
        client = preview.FreeModel(desk, **args, confirmed=True)
        client.meter = meter
        clients[provider] = client
    routes = preview.ProviderRoutes(clients)
    groq = Mock(status_code=200)
    groq.json.return_value = dict(usage={'total_tokens': 79}, choices=[dict(finish_reason='stop', message={'content': '{"ok":true}'})])
    post = Mock(side_effect=[Mock(status_code=429), groq])
    monkeypatch.setattr(requests.Session, 'post', post)
    assert routes('batch', 'prompt', {}) == {'ok': True}
    first, second = post.call_args_list
    assert first.kwargs['headers'] == {'x-goog-api-key': 'gemini-secret'}
    assert second.kwargs['headers'] == {'Authorization': 'Bearer groq-secret'}
    assert 'secret' not in str(meter) and meter[1]['total_tokens'] == 79
    assert all(not req.kwargs['allow_redirects'] and 'secret' not in req.args[0] for req in (first, second))
    assert desk.execute('SELECT scope FROM provider_pauses').fetchone()[0] == 'gemini'
    with pytest.raises(ValueError):
        routes('review', 'prompt', {})
    assert post.call_count == 2


@pytest.mark.asyncio
async def test_search_fallback_charges_both_attempts_no_secret_to_firecrawl(desk, monkeypatch):
    from unittest.mock import AsyncMock
    from handlers import search_api
    from news_prototype import editorial_preview as preview
    tavily = AsyncMock(side_effect=search_api.SearchProviderError('HTTP 429'))
    firecrawl = AsyncMock(return_value=[])
    monkeypatch.setattr(search_api, 'fetch_tavily', tavily)
    monkeypatch.setattr(search_api, 'fetch_firecrawl', firecrawl)
    search = dict(key='local', paused=False, tavily=0, firecrawl=0)
    for _ in range(2):
        assert not await preview.discover_evidence(desk, 'query', limits={86400: (2, 2)}, search=search)
    assert search['paused'] and search['tavily'] == search['firecrawl'] == 1
    tavily.assert_awaited_once_with('query', news=False, days=None, key='local')
    firecrawl.assert_awaited_once_with('query', news=False, days=None)


@pytest.mark.parametrize('bad', [None, 'identity', 'confidence', 'summary', 'wrong_ids', 'json'])
def test_http_success_batch_contract_and_early_stop(desk, monkeypatch, bad):
    import requests
    import json
    from unittest.mock import Mock
    from news_prototype import editorial_preview as preview
    for i in range(20):
        publish(desk, str(i), f'Видеоигра Маяк {i}')
    rows = {str(n): rate({'title': 'Маяк'}, 'games', 'test') for n in range(1, 6)}
    if bad == 'wrong_ids':
        rows.pop('4')
    elif bad and bad != 'json':
        rows['4'][bad] = {'private': 'never log'}
    content = 'private' if bad == 'json' else json.dumps({'entries': rows})
    response = Mock(status_code=200)
    response.json.return_value = {'choices': [{'finish_reason': 'stop', 'message': {'content': content}}]}
    post = Mock(return_value=response)
    monkeypatch.setattr(requests.Session, 'post', post)
    model = preview.FreeModel(desk, key='test', model=preview.DIRECT['groq'], provider='groq',
                              confirmed=True, limits={86400: (4, 100000)})
    groups, stats = preview.select_groups(desk, now=NOW, model=model, assessments=4, batch_size=5)
    schema = post.call_args.kwargs['json']['response_format']['json_schema']
    assert schema['strict'] and schema['schema']['required'] == list('12345')
    if bad:
        assert stats['invalid_' + bad] == stats['failed'] == post.call_count == 1
        assert stats['deferred'] == 15 and not groups and 'private' not in str(stats)
        assert not desk.execute('SELECT 1 FROM assessments').fetchone()
    else:
        assert stats['validated'] == 20 and post.call_count == 4 and groups


@pytest.mark.asyncio
async def test_github_readme_binds_project_with_single_source_caveat(desk, monkeypatch):
    import base64
    from unittest.mock import AsyncMock
    from news_prototype import editorial_worker as worker, editorial_store, editorial_selection
    url = 'https://github.com/team/example'
    ref = editorial_store.record_publication(desk, dict(source_id='github_new', title='Team/Example',
        summary='Tool', url=url, published_at=NOW.isoformat()), observed_at=NOW)
    info = dict(full_name='Team/Example', owner=dict(login='Team'), html_url=url, description='Tool',
                created_at=NOW.isoformat(), fork=False, private=False, archived=False, disabled=False)
    raw = b'A tool for checking documents. ' * 12
    readme = dict(content=base64.b64encode(raw).decode(), encoding='base64', type='file', size=len(raw), sha='abc')
    tree = dict(tree=[dict(type='blob',path='main.py')])
    fetch = AsyncMock(side_effect=[info, readme, tree, info, readme | {'size': 2}, tree, info | {'fork': True}])
    monkeypatch.setattr(worker, '_github_json', fetch)
    pages = await worker.prepare_sources(desk, [ref])
    docs = worker.reviewed_documents(pages, worker.automatic_decisions(desk, pages, {}))
    assert docs[ref]['primary'] and docs[ref]['author'] == 'Team'
    report = editorial_selection.review_candidate(desk, 1, dict(event_id='demo', topic='github',
        reports=[dict(revision=ref)]), documents=docs, claims={'Программа': {ref: ('supports', 'Tool')}},
        background='Описание', impact='Результат')
    assert not report['problems'] and 'single_account' in report['caveats']
    for _ in range(2):
        assert (await worker.prepare_sources(desk, [ref]))[ref]['error'] == 'unavailable'


@pytest.mark.asyncio
async def test_exact_telegram_widget_defaults_to_secondary(desk):
    from unittest.mock import AsyncMock
    from news_prototype import editorial_worker as worker, editorial_store
    url = 'https://t.me/Studio/45'
    ref = editorial_store.record_publication(desk, dict(source_id='studio', title='Релиз', url=url,
        published_at=NOW.isoformat()), observed_at=NOW)
    fetch = AsyncMock(return_value=dict(resolved_url=url + '?embed=1', summary='Релиз игры. ' * 10,
        metadata=dict(kind='telegram', author='Studio', canonical=url, article_markup=True,
                      published_at=NOW.isoformat())))
    pages = await worker.prepare_sources(desk, [ref], fetch=fetch)
    assert not worker.automatic_decisions(desk, pages, {})[ref]['primary']
    rule = dict(channel='Studio', author='Studio', primary=True)
    assert worker.automatic_decisions(desk, pages, {'studio': rule})[ref]['primary']
    assert not worker.automatic_decisions(desk, pages, {'studio': rule | {'channel': 'Other'}})


def test_audit_existing_draft_without_keys_or_database(tmp_path):
    from news_prototype import editorial_worker as worker
    rows = [dict(revision=str(i), summary=text, reason='Тест', url='https://example.org/story?private')
            for i, text in enumerate(['Roborock released a cleaner', 'Проверка наличия скрытой проверки',
                                      'Устройство меняет насадки'])]
    worker.write_json(tmp_path / 'selection.json', [dict(topic='technology', score=8, reports=[r]) for r in rows])
    result = worker.audit_candidates(tmp_path)
    assert [item['readable'] for item in result['unverified']] == [False, False, True]
    assert 'private' not in str(result) and len(list(tmp_path.iterdir())) == 1


def test_small_search_budget_balances_topics_and_disambiguates_projects(desk):
    from news_prototype import editorial_worker as worker, editorial_store
    groups, pages = [], {}
    for number, (topic, title) in enumerate([('github', 'Team/Switchblade'), ('technology', 'Курьёз с чипами'),
                                               ('technology', 'Робот-пылесос'), ('science', 'Ферменты PARP')]):
        url = 'https://github.com/team/switchblade' if not number else f'https://example.org/{number}'
        ref = editorial_store.record_publication(desk, dict(title=title, source_id='wire', url=url,
            published_at=NOW.isoformat()), observed_at=NOW)
        pages[ref] = dict(url=url)
        groups.append(dict(topic=topic, reports=[dict(revision=ref)]))
    plan = worker.search_plan(desk, groups, pages, 3)
    assert list(plan) == ['"team" "switchblade" GitHub', 'Курьёз с чипами', 'Ферменты PARP']
    ref = next(iter(pages))
    pages.update(unrelated=dict(related=[ref], text='Switchblade game'),
                 other=dict(related=[ref], text='OtherTeam/Switchblade'),
                 relevant=dict(related=[ref], text='Team/Switchblade launcher'))
    docs = {key: {} for key in pages}
    assert set(worker.linked_dossiers(groups, pages, docs)[ref]) == {ref, 'relevant'}


def test_review_evidence_and_revalidation_without_new_calls(desk):
    from news_prototype.editorial_preview import preview
    from unittest.mock import Mock
    dossiers = demo_sources(desk)
    cache = {}
    model = Mock(model='editor', side_effect=FixtureEditor())
    options = dict(now=NOW, day=NOW.date(), slot='morning', model=model, dossiers=dossiers, review_cache=cache)
    first = preview(desk, 123, assessments=2, reviews=1, **options)
    entry, = first['evidence'].values()
    assert len(entry['sources']) == 2 and 'claims' not in entry
    model.reset_mock()
    again = preview(desk, 123, reviews=0, **options)
    assert again['messages'] == first['messages'] and again['stats']['review_cache_hits'] == 1
    model.assert_not_called()
    next(iter(cache.values()))['body'] = 'Лишняя ссылка https://example.com'
    assert not preview(desk, 123, reviews=0, **options)['messages']
    next(iter(next(iter(dossiers.values())).values()))['text'] += ' Уточнение.'
    assert list(preview(desk, 123, reviews=0, **options)['skipped'].values()) == [['review_budget']]


def test_reader_does_not_downgrade_or_print_controls(tmp_path):
    from news_prototype import editorial_worker as worker
    worker.write_json(tmp_path / 'candidates.json', ['Не публиковать'])
    worker.write_json(tmp_path / 'previous-preview.json', ['Старый выпуск'])
    assert 'нет проверенных' in worker.read_paper(tmp_path)
    worker.write_json(tmp_path / 'preview.json', worker.packet(1, NOW.date(), 'morning',
        ['ПРЕДПРОСМОТР · Новости\nНаука\nЗаметка\x1b[0m']))
    paper = worker.read_paper(tmp_path)
    assert 'Наука\nЗаметка' in paper and '\x1b' not in paper and 'Старый' not in paper


def test_local_evidence_never_reuses_namesakes_or_changed_material(desk):
    from news_prototype import editorial_worker as worker, editorial_store
    ref = publish(desk, 'project', 'Новая видеоигра')
    group = dict(reports=[dict(revision=ref)])
    url = 'https://press.example/story'
    hit = editorial_store.record_publication(desk, dict(source_id='extra_search', title='Статья',
        url=url, published_at=NOW.isoformat()), observed_at=NOW)
    pages = {ref: dict(url='https://github.com/studio/project', title='studio/project')}
    page = dict(url=url, text='Другой project', related=[ref], flags=['verify_search_hit'],
                published_at=NOW.isoformat(timespec='microseconds'))
    page['digest'] = worker._digest(page)
    for text in ('Другой project', 'studio/project'):
        page['text'] = text
        worker.local_evidence(desk, [group], pages, NOW, {}, {hit: page})
        assert hit not in pages
    page['digest'] = worker._digest(page)
    pending, counts = worker.local_evidence(desk, [group], pages, NOW, {}, {hit: page})
    assert not pending and counts['reused'] == 1 and hit in pages


def test_newspaper_preserves_numbers_in_names(desk):
    from news_prototype.editorial_preview import preview
    class Writer(FixtureEditor):
        def __call__(self, stage, instructions, data):
            if stage == 'review':
                return dict(headline='Warhammer 40,000', body='Игра переехала на февраль.')
            return super().__call__(stage, instructions, data)
    result = preview(desk, 123, now=NOW, day=NOW.date(), slot='morning', model=Writer(),
                     dossiers=demo_sources(desk), assessments=2, reviews=1)
    assert result['posts'][0]['headline'] == 'Warhammer 40,000'


def test_structured_navigation_not_another_article():
    import json
    from news_prototype.article_fetch import extract_article_info
    text = 'Полный текст заметки для проверки соответствия. ' * 5
    article = dict(articleBody=text, author={'name': 'Desk'}, isAccessibleForFree=True,
                   **{'@type': 'NewsArticle'})
    def parse(records):
        html = ''.join('<script type="application/ld+json">' + json.dumps(i) + '</script>' for i in records)
        meta = {}
        extract_article_info((html + '<article><p>' + text + '</p></article>').encode(),
                             for_review=True, metadata=meta)
        return 'matched_article' in meta
    graph = {'@graph': [{'@type': 'BreadcrumbList'}, article]}
    assert parse([{'@type': 'WebSite'}, graph])
    assert not parse([graph, article])
    assert not parse([graph, {'articleBody': 'Hidden'}])


@pytest.mark.asyncio
async def test_publisher_replay_and_search_budget(tmp_path):
    from news_prototype import editorial_store, editorial_worker as worker
    url = 'https://studio.example/post'
    text = 'Полное описание эксперимента. ' * 12

    async def fetch(address, *, for_review):
        return dict(metadata=dict(author='Alice', canonical=url, published_at=NOW.isoformat(),
                                  article_markup=True), summary=text, resolved_url=url)

    with editorial_store.open_store(tmp_path / 'editorial.db') as db:
        ref = editorial_store.record_publication(db, dict(source_id='studio', title='Эксперимент',
            summary=text, url=url, published_at=NOW.isoformat()), observed_at=NOW)
        pages = await worker.prepare_sources(db, [ref], fetch=fetch)
        groups = [dict(topic='science', reports=[dict(revision=ref)])]
        press = dict(host='press.example', primary=False, allow_search=True, authors=['Desk'])
        studio = dict(host='studio.example', primary=True, authors=['Alice', 'Bob'])
        counts = Counter()
        assert worker.needs_search(db, groups, pages, {}, counts) == groups
        assert worker.needs_search(db, groups, pages, {'studio': studio, 'press': press}, counts) == groups
        groups[0]['topic'] = 'games'
        assert not worker.needs_search(db, groups, pages, {}, counts)
        assert counts == {'source_sufficient': 1}
    worker.write_json(tmp_path / 'sources.json', pages)
    worker.write_json(tmp_path / 'selection.json', groups)
    assert worker.audit_publishers(tmp_path)['documents'][0]['status'] == 'secondary'
    for names in (['*'], 'Alice', ['Bob'], ['Alice', None]):
        worker.write_json(tmp_path / 'publishers.json', dict(studio=studio | dict(authors=names)))
        assert worker.audit_publishers(tmp_path)['documents'][0]['status'] == 'author_mismatch'
    worker.write_json(tmp_path / 'publishers.json', dict(studio=studio))
    result = worker.audit_publishers(tmp_path)
    assert result['events'] == {'ready_for_review': 1}
    assert result['documents'][0]['status'] == 'primary'
    assert text.strip() not in str(result) and not (tmp_path / 'preview.json').exists()


def test_new_event_wins_limited_slot_only_for_owner_who_received_old_story(desk):
    from news_prototype import editorial_selection as selection, editorial_store as store
    first = publish(desk, 'old', 'Видеоигра v1')
    options = dict(now=NOW, model='fixture', evaluate=rate, budget=2, per_topic=1)
    groups, _ = selection.shortlist(desk, **options)
    key = groups[0]['event_id']
    store.record_event(desk, key, expected_version=0, headline='Игра', topic='games',
                       revisions=[first], recorded_at=NOW)
    issue = store.save_edition(desk, 123, NOW.date(), 'morning', [dict(body='Игра', events=[(key, 1)])])
    store.finish_part(desk, 123, store.claim_part(desk, 123, issue)['attempt'], 'sent', 1)
    second = publish(desk, 'new', 'Видеоигра v2')
    options['evaluate'] = lambda *a: rate(*a) | {'score': 7}
    for owner, ref in [(123, second), (124, first)]:
        selected, _ = selection.shortlist(desk, owner=owner, **options)
        assert selected[0]['reports'][0]['revision'] == ref


def test_failed_freeze_rolls_back_events_and_allows_retry(desk):
    import sqlite3
    from news_prototype.editorial_preview import build_edition
    options = dict(now=NOW, day=NOW.date(), slot='morning', model=FixtureEditor(),
                   dossiers=demo_sources(desk), assessments=2, reviews=1, review_cache={})
    desk.execute("CREATE TEMP TRIGGER refuse BEFORE INSERT ON edition_evidence BEGIN SELECT RAISE(ABORT,'fail'); END")
    with pytest.raises(sqlite3.IntegrityError):
        build_edition(desk, 123, **options)
    for table in ('event_versions', 'event_claims', 'editions', 'edition_parts', 'archive_search'):
        assert not desk.execute('SELECT 1 FROM ' + table).fetchone()
    desk.execute('DROP TRIGGER refuse')
    options.update(assessments=0, reviews=0)
    assert build_edition(desk, 123, **options)


def test_trial_trace_redacts_paths_and_distinguishes_network_failures():
    import socket
    import ssl
    from news_prototype import editorial_diagnostics as diag
    rows = []
    with diag.capture(rows):
        for exc in [socket.gaierror('private'), ssl.SSLError('private'), TimeoutError('private')]:
            with pytest.raises(OSError), diag.request('article', url='https://example.org/private?token=private'):
                raise exc
        with diag.request('feed', source='one'):
            diag.response(301)
            diag.response(403)
        for body in [b'<title>Just a moment...', b'{"isAccessibleForFree": false}']:
            with diag.request('article'):
                diag.inspect_body(body)
    assert [r['error'] for r in rows[:3]] == ['dns', 'tls', 'timeout']
    assert rows[3]['http'] == [301, 403] and rows[3]['redirects'] == 1
    assert rows[4]['access_hint'] == 'possible_challenge' and rows[5]['access_hint'] == 'possible_paywall'
    assert 'private' not in str(rows) and all(r['ms'] >= 0 for r in rows)
    with diag.request('feed', source='unrelated'):
        diag.response(200)
    assert len(rows) == 6


def test_local_snapshot_retention_replays_without_original_db(tmp_path, monkeypatch):
    from news_prototype import editorial_diagnostics as diag, editorial_worker as worker, editorial_store
    path = tmp_path / 'editorial.db'
    with editorial_store.open_store(path) as db:
        ref = publish(db, 'a', 'Видеоигра')
    worker.write_json(tmp_path / 'sources.json', {ref: {'error': 'unavailable'}})
    worker.write_json(tmp_path / 'selection.json', [dict(topic='games', reports=[dict(revision=ref)])])
    worker.write_json(tmp_path / 'config.json', dict(token='private'))
    expected = worker.audit_publishers(tmp_path)
    snapshots = [diag.retain(tmp_path) for _ in range(5)]
    assert sorted(p.name for p in (tmp_path / 'snapshots').iterdir()) == snapshots[-3:]
    assert all('private' not in p.read_text() for p in (tmp_path / 'snapshots').glob('*/*'))
    monkeypatch.setattr(diag, 'SNAPSHOT_LIMIT', 1)
    assert diag.retain(tmp_path) == 'too_large'
    path.unlink()
    assert worker.audit_publishers(tmp_path, snapshot=snapshots[-1]) == expected
    assert not path.exists()
    with pytest.raises(ValueError):
        worker.audit_publishers(tmp_path, snapshot='../')


@pytest.mark.parametrize('multi,fields', [(True, ['GROQ_KEYS', 'GEMINI_KEYS', 'TAVILY_API_KEY']),
                                         (True, ['GEMINI_KEYS']), (True, []), (False, ['GROQ_KEYS'])])
def test_saved_trial_without_prompt(tmp_path, monkeypatch, capsys, multi, fields):
    import sys
    from unittest.mock import Mock
    from news_prototype import editorial_worker as worker
    tmp_path.chmod(0o700)
    keys = {field: ['private'] for field in fields}
    monkeypatch.setattr(worker, 'key_settings', lambda path: keys)
    monkeypatch.setattr(os, 'nice', lambda value: None)
    monkeypatch.setattr(os, 'umask', lambda value: None)
    monkeypatch.setattr('builtins.input', lambda *a: pytest.fail('Unexpected prompt'))
    monkeypatch.setattr(sys, 'argv', ['worker', 'trial', '--network', '--root', str(tmp_path),
                                     '--key-dir', str(tmp_path)] + (['--multi'] if multi else []))
    run = Mock(return_value={'result': 'collection_only'})
    monkeypatch.setattr(worker, 'trial', run)
    if multi and 'GEMINI_KEYS' not in fields:
        with pytest.raises(SystemExit):
            worker.main()
        run.assert_not_called()
        return
    worker.main()
    expected = {field.split('_')[0].lower(): ['private'] for field in fields if field != 'GROQ_KEYS'} if multi else {}
    run.assert_called_once_with(tmp_path.resolve(), key='', confirmed=expected)
    assert 'private' not in capsys.readouterr().out


@pytest.mark.asyncio
@pytest.mark.parametrize('source,author', [('ras', 'rasofficial'), ('igromania', 'igromania')])
async def test_trial_channel_is_not_primary(desk, tmp_path, source, author):
    from unittest.mock import AsyncMock
    from news_prototype import editorial_worker as worker, editorial_store
    url = f'https://t.me/{author}/45'
    ref = editorial_store.record_publication(desk, dict(source_id=source, title='Анонс', url=url,
        published_at=NOW.isoformat()), observed_at=NOW)
    fetch = AsyncMock(return_value=dict(resolved_url=url, summary='Анонс игры. ' * 12,
        metadata=dict(kind='telegram', author=author, canonical=url, article_markup=True,
                      published_at=NOW.isoformat())))
    pages = await worker.prepare_sources(desk, [ref], fetch=fetch)
    rules = worker.trial_publishers(tmp_path)
    assert worker.automatic_decisions(desk, pages, rules)[ref]['primary'] is False
    assert not worker.search_hosts(rules)
    worker.write_json(tmp_path / 'publishers.json', {})
    assert worker.trial_publishers(tmp_path) == {}


@pytest.mark.asyncio
async def test_trial_byline_requires_matching_full_article_and_can_find_original(desk, tmp_path):
    from news_prototype import editorial_worker as worker, editorial_store
    from unittest.mock import AsyncMock
    rules = worker.trial_publishers(tmp_path)
    url = 'https://variety.com/2026/story'
    body = 'Статья о проекте team/example и его применении. ' * 8
    ref = editorial_store.record_publication(desk, dict(source_id='variety_film', title='Новость',
        summary='Отдельная аннотация ленты', url=url, published_at=NOW.isoformat()), observed_at=NOW)
    meta = dict(author='Автор', canonical=url, article_markup=True, published_at=NOW.isoformat())
    fetch = AsyncMock(return_value=dict(resolved_url=url, summary=body, metadata=meta))
    pages = await worker.prepare_sources(desk, [ref], fetch=fetch)
    assert not worker.automatic_decisions(desk, pages, rules)
    meta['matched_article'] = dict(author='Другой', title='Новость', url=url, date=NOW.isoformat())
    pages[ref]['digest'] = worker._digest(pages[ref])
    assert not worker.automatic_decisions(desk, pages, rules)
    meta['matched_article']['author'] = 'Автор'
    pages[ref]['digest'] = worker._digest(pages[ref])
    assert worker.automatic_decisions(desk, pages, rules)[ref]['primary'] is False
    groups = [dict(reports=[dict(revision=ref)])]
    for repo in ('team/example', 'team/example2'):
        editorial_store.record_publication(desk, dict(source_id='github_new', title=repo,
            url='https://github.com/' + repo, published_at=NOW.isoformat()), observed_at=NOW)
    pending, _ = worker.local_evidence(desk, groups, pages, NOW, rules, {})
    assert len(pending) == 1 and list(pending.values()) == [[ref]]


def test_snapshot_single_github_ready_for_review_not_published(tmp_path):
    from news_prototype import editorial_store, editorial_worker as worker, editorial_diagnostics as diag
    url = 'https://github.com/team/example'
    item = dict(source_id='github_new', title='Team/Example', summary='Ускоряет сборку втрое',
                url=url, published_at=NOW.isoformat())
    with editorial_store.open_store(tmp_path / 'editorial.db') as db:
        ref = editorial_store.record_publication(db, item, observed_at=NOW)
    page = dict(url=url, published_at=NOW.isoformat(timespec='microseconds'), flags=[],
                metadata=dict(kind='github', author='Team', readme_sha='a'*40),
                text='Team/Example\nУскоряет сборку втрое\n' + 'README secret. '*20)
    page['digest'] = worker._digest(page)
    worker.write_json(tmp_path / 'selection.json', [dict(topic='github', reports=[dict(revision=ref)])])
    worker.write_json(tmp_path / 'sources.json', {ref: page})
    number = diag.retain(tmp_path)
    baseline = worker.audit_publishers(tmp_path, snapshot=number)
    assert baseline['events'] == {'ready_for_review': 1}
    assert not (tmp_path / 'preview.json').exists()
    page['text'] += 'изменение'
    worker.write_json(tmp_path / 'snapshots' / number / 'sources.json', {ref: page})
    assert worker.audit_publishers(tmp_path, snapshot=number)['events'] == {'missing_documents': 1}


def test_history_only_sent_matching_headlines_and_scoped_to_owner(desk):
    from news_prototype import editorial_store as store, editorial_preview as paper
    old = publish(desk, 'earlier', 'Видеоигра «Маяк» получила демоверсию')
    store.record_event(desk, 'old', expected_version=0, headline='Вышла демоверсия «Маяка»',
                       topic='games', revisions=[old], recorded_at=NOW)
    issue = store.save_edition(desk, 123, NOW.date(), 'morning', [dict(body='Демоверсия Маяк', events=[('old', 1)])])
    def history(owner):
        return store.history_context(desk, owner, 'games', 'Маяк', NOW, 'new')
    assert not history(123)
    store.finish_part(desk, 123, store.claim_part(desk, 123, issue)['attempt'], 'sent', 1)
    assert history(123) == [dict(day=NOW.date().isoformat(), headline='Вышла демоверсия «Маяка»')]
    assert not history(124) and not store.history_context(desk, 123, 'games', 'Маяк', NOW, 'old')
    dossiers = demo_sources(desk)
    class Historical(FixtureEditor):
        def __call__(self, stage, prompt, data):
            if stage == 'assess':
                return rate(data, 'games', prompt) | dict(tags=['history:Маяк'], identity=['game', 'play', 'new'])
            assert data['history'] == history(123)
            return super().__call__(stage, prompt, data)
    result = paper.preview(desk, 123, now=NOW, day=NOW.date(), slot='evening', model=Historical(),
                           dossiers=dossiers, assessments=3, reviews=1)
    assert result['stats']['history_hits'] == 1 and result['messages']


def test_editorial_conflict_and_sensitive_claims(desk):
    from news_prototype import editorial_preview as paper
    docs = demo_sources(desk)
    pair = list(next(iter(docs.values())).values())
    for i, doc in enumerate(pair):
        doc['text'] = ['Кооператив доступен уже сейчас.', 'Кооператив отложен до осени.'][i]
    class Reporter(FixtureEditor):
        statement = 'Кооператив уже доступен.'
        def __call__(self, stage, prompt, data):
            if stage == 'assess':
                return rate(data, 'games', prompt)
            assert 'Если версии расходятся' in prompt and 'не давай медицинских советов' in prompt.lower()
            assert len(data['documents']) == 2
            return dict(headline='Когда можно будет сыграть вдвоём?', body='У двух источников разные даты.')
    model = Reporter()
    def run():
        return paper.preview(desk, 123, now=NOW, day=NOW.date(), slot='morning', model=model,
                             dossiers=docs, assessments=2, reviews=1)
    msg, = run()['messages']
    assert 'У двух источников разные даты.' in msg and 'Источники:' in msg


def test_five_single_source_stories_end_to_end(desk):
    from news_prototype import editorial_store as store, editorial_preview as paper, editorial_worker as worker
    pages, stories = {}, {}
    items = [
        ('ras', 'science', 'https://t.me/rasofficial/42', 'Физики измерили остывание керамики',
         'Чай остыл. На этот раз по плану', 'В лаборатории сравнили, как быстро остывают образцы керамики.'),
        ('igromania', 'games', 'https://t.me/igromania/13', 'Видеоигра «Маяк» получила кооператив',
         'Теперь есть на кого свалить кораблекрушение', 'В «Маяке» теперь можно управлять кораблём вдвоём.'),
        ('github_new', 'github', 'https://github.com/demo/desk', 'demo/desk',
         'Порядок на столе. Пока только в README', 'По словам автора, Desk раскладывает файлы по папкам.'),
        ('github_new', 'github', 'https://github.com/demo/tea', 'demo/tea',
         'Чайник обзавёлся секретарём', 'Автор Tea обещает напоминание о заварке.'),
        ('variety_film', 'technology', 'https://variety.com/example', 'Смартфон получил календарь',
         'Совещание наконец отменили', 'Календарь на смартфоне научился отменять встречи.'),
    ]
    for source, topic, url, title, headline, claim in items:
        summary = 'Отдельная аннотация' if source == 'variety_film' else ''
        ref = store.record_publication(desk, dict(source_id=source, url=url, title=title, summary=summary,
                                      published_at=NOW.isoformat()), observed_at=NOW)
        with desk:
            desk.execute('INSERT OR IGNORE INTO source_status VALUES (?,?,?,?,?,NULL,1,0)',
                         (source, source, url, topic, NOW.isoformat()))
        meta = dict(article_markup=True, canonical=url, published_at=NOW.isoformat())
        if topic == 'github':
            meta.update(kind='github', author='demo', readme_sha='b'*40)
        elif source == 'variety_film':
            meta.update(author='Reporter', matched_article=dict(author='Reporter', title=title,
                                                                date=NOW.isoformat(), url=url))
        else:
            meta.update(kind='telegram', author=url.split('/')[3])
        page = dict(url=url, declared=url, resolved=url, text=title+' '+claim*6, metadata=meta,
                    flags=[], published_at=NOW.isoformat(timespec='microseconds'))
        page['digest'] = worker._digest(page)
        pages[ref] = page
        stories[url] = (headline, claim)
    documents = worker.reviewed_documents(pages, worker.automatic_decisions(desk, pages, {}))
    assert len(documents) == 5
    class Sample:
        model = 'fixture'
        def __call__(self, stage, prompt, data):
            if stage == 'batch':
                return {k: rate(row, row['topic'], prompt) for k, row in data['entries'].items()}
            headline, claim = stories[data['documents']['1']['url']]
            return dict(headline=headline, body=claim, claims={claim: {'1': ['supports', claim]}})
    result = paper.preview(desk, 123, now=NOW, day=NOW.date(), slot='morning', model=Sample(),
                           documents=documents, assessments=1, batch_size=5, reviews=5)
    assert result['stats']['included'] == 5 and result['stats']['reviews'] == 5
    text = '\n'.join(result['messages'])
    assert text.count('Источник: https://') == 5
    assert 'Независимого подтверждения' not in text and 'проект не тестировала' not in text
    class Partial(Sample):
        def __call__(self, stage, prompt, data):
            if stage == 'review' and data['documents']['1']['url'].endswith('/desk'):
                raise TimeoutError
            return super().__call__(stage, prompt, data)
    partial = paper.preview(desk, 123, now=NOW, day=NOW.date(), slot='morning', model=Partial(),
                            documents=documents, batch_size=5, reviews=5)
    assert partial['stats']['included'] == 4 and list(partial['skipped'].values()) == [['review_failed']]


@pytest.mark.asyncio
async def test_optional_lookup_failure_keeps_original_and_rejects_unknown_tool(desk, monkeypatch):
    from unittest.mock import AsyncMock
    from news_prototype import editorial_worker as worker, editorial_preview as paper
    ref = publish(desk, 'game', 'Новая видеоигра «Маяк»')
    group = dict(topic='games', reports=[dict(revision=ref, tags=['web:release'])])
    pages = {ref: dict(url='https://example.org/game')}
    plan = worker.search_plan(desk, [group], pages, 1)
    assert list(plan) == ['Новая видеоигра «Маяк» release notes']
    monkeypatch.setattr(paper, 'discover_evidence', AsyncMock(side_effect=TimeoutError()))
    await worker.supplement(desk, pages, list(plan), {}, NOW, lambda: False, plan=plan)
    assert list(pages) == [ref]
    group['reports'][0]['tags'] = ['web:private']
    assert 'private' not in str(worker.search_plan(desk, [group], pages, 1))


@pytest.mark.asyncio
async def test_provider_limits_preserve_meter_and_pause_search_across_runs(desk, monkeypatch):
    from unittest.mock import AsyncMock
    from handlers import search_api
    from news_prototype import editorial_preview as preview, editorial_store as store
    limits = store.PROVIDER_LIMITS
    for _ in range(15):
        assert store.reserve_usage(desk, 'editorial:groq', limits=limits, units=100000)
    assert not store.reserve_usage(desk, 'editorial:gemini', limits={}, units=1)
    assert not store.reserve_usage(desk, 'editorial:gemini', limits={86400: (14, 500000)}, units=1)
    assert store.reserve_usage(desk, 'editorial:gemini', limits=limits, units=1)
    for _ in range(3):
        assert store.reserve_usage(desk, 'editorial:tavily', limits=limits, units=1)
    error = search_api.SearchProviderError('HTTP 429', status=429, headers={'Retry-After': '7200'})
    tavily, fire = AsyncMock(side_effect=error), AsyncMock(side_effect=[[], error])
    monkeypatch.setattr(search_api, 'fetch_tavily', tavily)
    monkeypatch.setattr(search_api, 'fetch_firecrawl', fire)
    for _ in range(3):
        search = dict(key='private', paused=False, tavily=0, firecrawl=0)
        assert await preview.discover_evidence(desk, 'тема', limits=limits, search=search) == []
    assert tavily.await_count == 1 and fire.await_count == 2
    assert set(search['resume_at']) == {'tavily', 'firecrawl'}
    assert min(search['resume_at'].values()) > preview.time.time() + 7100
    assert desk.execute('SELECT count(*) FROM quota_reservations').fetchone()[0] == 22


def test_account_pause_reorder_and_recovery(desk, monkeypatch):
    from key_rotation import Rotation
    from news_prototype import editorial_preview as preview, editorial_store
    from unittest.mock import Mock
    import requests
    sleeps = []
    monkeypatch.setattr(preview.time, "sleep", sleeps.append)
    now = [1800000000]
    monkeypatch.setattr(preview.time, 'time', lambda: now[0])
    limited = Mock(status_code=429, headers={'Retry-After': '120'})
    limited.json.return_value = {'error': {'message': 'Rate limit reached in organization abc'}}
    ok = Mock(status_code=200)
    ok.json.return_value = dict(choices=[dict(finish_reason='stop', message=dict(content='{}'))])
    post = Mock(side_effect=[limited, ok, ok, ok, ok])
    monkeypatch.setattr(requests.Session, 'post', post)

    def client(keys):
        return preview.FreeModel(desk, key=Rotation(keys), model=preview.DIRECT['groq'],
            provider='groq', confirmed=True, limits=editorial_store.PROVIDER_LIMITS)

    client(['first', 'second'])('batch', '', {})
    model = client(['second', 'first'])
    model('batch', '', {})
    model('batch', '', {})
    now[0] += 122
    model('batch', '', {})
    assert [c.kwargs['headers']['Authorization'] for c in post.call_args_list] == [
        'Bearer first', 'Bearer second', 'Bearer second', 'Bearer second', 'Bearer first']
    assert len(sleeps) == 1 and 2 <= sleeps[0] <= 3.5
    assert 'first' not in desk.execute('SELECT scope FROM provider_pauses').fetchone()[0]


@pytest.mark.parametrize('code', ['json_validate_failed', 'unknown'])
def test_review_fallback_keeps_same_story(desk, monkeypatch, code):
    from news_prototype import editorial_preview as p, editorial_store
    from unittest.mock import Mock
    import requests
    bad = Mock(status_code=400)
    bad.json.return_value = {'error': {'code': code, 'message': 'private'}}
    ok = Mock(status_code=200)
    ok.json.return_value = dict(choices=[dict(finish_reason='stop', message=dict(content='{"ok":true}'))])
    post = Mock(side_effect=[Mock(status_code=503), bad, ok])
    monkeypatch.setattr(requests.Session, 'post', post)
    clients = {name: p.FreeModel(desk, key='secret', model=model, provider=name, confirmed=True,
               limits=editorial_store.PROVIDER_LIMITS) for name, model in dict(p.DIRECT, openrouter='test/a:free').items()}
    meter = []
    for client in clients.values():
        client.meter = meter
    assert p.ProviderRoutes(clients)('review', 'JSON', {'story': 1}) == {'ok': True}
    assert [m['provider'] for m in meter] == ['gemini', 'groq', 'openrouter' if code == 'unknown' else 'groq']
    assert 'response_format' not in post.call_args_list[-1].kwargs['json']
    assert 'private' not in str(meter)


def test_gemini_outage_cooldown(desk, monkeypatch):
    from news_prototype import editorial_preview as p, editorial_store
    from unittest.mock import Mock
    import requests
    post = Mock(return_value=Mock(status_code=503, headers={}))
    monkeypatch.setattr(requests.Session, 'post', post)
    client = p.FreeModel(desk, key='secret', model=p.DIRECT['gemini'], provider='gemini',
                         confirmed=True, limits=editorial_store.PROVIDER_LIMITS)
    for error in (p.RouteUnavailable, p.ProviderPaused):
        with pytest.raises(error):
            client('review', 'JSON', {})
    assert post.call_count == 1
    assert desk.execute("SELECT resume_at FROM provider_pauses WHERE scope='model:gemini-3.5-flash-lite'").fetchone()[0] >= p.time.time() + 59


@pytest.mark.parametrize('attempts,headers,expected', [(3, {}, 2), (1, {}, 1), (3, {'Retry-After': '180'}, 1)])
def test_gemini_retries_same_story_before_groq(desk, monkeypatch, attempts, headers, expected):
    from news_prototype import editorial_preview as p, editorial_store
    from key_rotation import Rotation
    from unittest.mock import Mock
    import requests
    ok = Mock(status_code=200)
    ok.json.return_value = {'candidates': [{'finishReason': 'STOP', 'content': {'parts': [{'text': '{"ok":true}'}]}}]}
    post = Mock(side_effect=[Mock(status_code=503, headers=headers), ok])
    monkeypatch.setattr(requests.Session, 'post', post)
    sleeps = []
    monkeypatch.setattr(p.time, 'sleep', sleeps.append)
    monkeypatch.setattr(p.time, 'monotonic', lambda: 10)
    cfg = dict(model='gemini-3.1-flash-lite', attempts=attempts, retry_min_ms=3000, retry_max_ms=3000)
    client = p.FreeModel(desk, key=Rotation(['a', 'b', 'c']), model=cfg['model'], gemini=cfg,
                         provider='gemini', confirmed=True, limits=editorial_store.PROVIDER_LIMITS)
    backup = Mock(stopped=False, model='backup', return_value={'fallback': True})
    result = p.ProviderRoutes({'gemini': client, 'groq': backup})('review', 'JSON', {'story': 1})
    assert post.call_count == expected
    if expected == 2:
        assert result == {'ok': True} and sleeps == [3] and not backup.called
        assert [c.kwargs['headers']['x-goog-api-key'] for c in post.call_args_list] == ['a', 'b']
        assert post.call_args_list[0].kwargs['json'] == post.call_args_list[1].kwargs['json']
    else:
        assert result == {'fallback': True} and not sleeps


@pytest.mark.parametrize('bad', [{'model': 'other'}, {'attempts': True}, {'retry_max_ms': 1}, {'unknown': 2}])
def test_gemini_config_rejects_invalid_settings(bad):
    from news_prototype.editorial_preview import gemini_settings
    with pytest.raises(ValueError):
        gemini_settings(bad)


def test_flash_review_then_lite_on_outage(desk, monkeypatch):
    from news_prototype import editorial_preview as p, editorial_store
    from unittest.mock import Mock
    import requests
    ok = Mock(status_code=200)
    ok.json.return_value = {'modelVersion': 'gemini-3.5-flash-lite', 'candidates': [
        {'finishReason': 'STOP', 'content': {'parts': [{'text': '{"ok":true}'}]}}]}
    post = Mock(side_effect=[Mock(status_code=503, headers={}), ok, ok])
    monkeypatch.setattr(requests.Session, 'post', post)
    meter, clients = [], {}
    for name, model in [('flash', p.FLASH), ('gemini', p.DIRECT['gemini'])]:
        clients[name] = p.FreeModel(desk, key='fixture', model=model, provider='gemini', confirmed=True,
            limits=editorial_store.PROVIDER_LIMITS, gemini={'interval_ms': 0})
        clients[name].meter = meter
    routes = p.ProviderRoutes(clients)
    for _ in range(2):
        assert routes('review', 'JSON', {}) == {'ok': True}
    assert [m['model'] for m in meter] == [p.FLASH, p.DIRECT['gemini'], p.DIRECT['gemini']]
    assert meter[-1]['model_version'] == p.DIRECT['gemini']


@pytest.mark.parametrize('tone,marker', [('1', 'Живая насмешка'), ('2', 'Будь язвительнее'), ('3', 'Дерзкая сатира')])
def test_author_voice_and_long_article(desk, tone, marker):
    from news_prototype.editorial_preview import preview
    class Columnist(FixtureEditor):
        def __call__(self, stage, instructions, data):
            result = super().__call__(stage, instructions, data)
            if stage == 'review':
                assert marker in instructions and 'во всей статье' in instructions
                assert "без приветствия, обращения к читателям или приглашения выпить" in instructions
                result['body'] = 'Вдвоём веселее. ' * 150 + '\nИграть будем или инструкцию дочитаем?'
            return result
    result = preview(desk, 123, now=NOW, day=NOW.date(), slot='morning', tone=tone,
                     model=Columnist(), dossiers=demo_sources(desk), assessments=2, reviews=1)
    message, = result['messages']
    assert 'Играть будем' in message and 'В одной партии' not in message


def test_flash_http_200_truncated_uses_lite(desk, monkeypatch):
    import requests
    from unittest.mock import Mock
    from news_prototype import editorial_preview as p, editorial_store
    cut = Mock(status_code=200)
    cut.json.return_value = {'usageMetadata': {'thoughtsTokenCount': 2399, 'totalTokenCount': 4297},
                             'candidates': [{'finishReason': 'MAX_TOKENS'}]}
    post = Mock(return_value=cut)
    monkeypatch.setattr(requests.Session, 'post', post)
    flash = p.FreeModel(desk, key='fixture', model=p.FLASH, provider='gemini', confirmed=True,
                        limits=editorial_store.PROVIDER_LIMITS)
    flash.meter = []
    lite = Mock(stopped=False, last_response=None, model=p.DIRECT['gemini'], return_value={'ok': True})
    routes = p.ProviderRoutes({'flash': flash, 'gemini': lite})
    assert routes('review', 'JSON', {}) == {'ok': True}
    config = post.call_args.kwargs['json']['generationConfig']
    assert config['thinkingConfig']['thinkingLevel'] == 'MINIMAL' and config['maxOutputTokens'] == 4096
    assert flash.meter[0]['finish_reason'] == 'MAX_TOKENS' and flash.meter[0]['thinking_tokens'] == 2399
    lite.assert_called_once_with('review', 'JSON', {})


def test_resilient_assessment_keeps_indexes_and_next_batch(desk):
    from news_prototype.editorial_selection import shortlist
    for i in range(10):
        publish(desk, str(i), 'Видеоигра Маяк ' + str(i))
    batches = []
    def evaluate(entries):
        batches.append(entries)
        results = [rate(*entry) for entry in entries]
        if len(batches) == 1:
            results[2]['identity'] = ['bad']
        return results
    _, stats = shortlist(desk, now=NOW, model='test', evaluate=evaluate, budget=2, batch_size=5, resilient=True)
    assert stats['validated'] == 9 and stats['invalid_identity'] == 1
    assert not desk.execute('SELECT 1 FROM assessments WHERE revision=?', (batches[0][2][0]['revision'],)).fetchone()


@pytest.mark.asyncio
async def test_channel_preview_no_delivery(desk, tmp_path, monkeypatch):
    import json
    from unittest.mock import AsyncMock
    from news_prototype import editorial_channel as ch, editorial_preview as p, news_image_fetch
    from news_prototype.article_fetch import ArticleError
    paper = p.preview(desk, 123, now=NOW, day=NOW.date(), slot='morning', model=FixtureEditor(),
                      dossiers=demo_sources(desk), assessments=2, reviews=1)
    post, = paper['posts']
    assert post['story'] in paper['messages'][0]
    posts = [dict(post, id=i+1, topic=t) for i, t in enumerate(p.SECTIONS)]
    posts[0]['story'] = 'Заголовок\n<script> ' + 'я' * 1500 + '\nИсточник: https://example.org/'
    cfg = ch.settings(tmp_path) | {'jitter': 0}
    pages = {post['refs'][0]: {'media': {'kind': 'photo', 'url': 'https://example.org/img'}}}
    monkeypatch.setattr(news_image_fetch, 'fetch_thumbnail', AsyncMock(side_effect=ArticleError('нет')))
    summary = await ch.render(tmp_path, posts, pages, NOW.replace(hour=6), cfg, lambda: False)
    assert summary['none'] == 5 and not summary['drafts']
    html = (tmp_path / 'channel.html').read_text()
    assert '<script>' not in html and '&lt;script&gt;' in html and html.count('<article ') == 5
    plan = json.loads((tmp_path / 'channel-plan.json').read_text())
    assert plan['dry_run'] and [i['minute'] for i in plan['items']] == [420, 480, 481, 541, 601, 661, 1230]
    blocks = plan['items'][0]['rich_message']['blocks']
    assert blocks[1]['type'] == 'paragraph' and len(blocks[1]['text']) > 1024
    assert all(i['minute'] is None for i in ch.schedule(posts, NOW.replace(hour=23), cfg))
    assert await ch.picture(post, pages, 'original') == ('', 'none')
    jpeg = sample_jpeg()
    monkeypatch.setattr(news_image_fetch, 'fetch_thumbnail', AsyncMock(return_value=jpeg))
    assert await ch.picture(post, pages, 'auto') == (jpeg, 'original')
    (tmp_path / 'channel.json').write_text('{"spacing":0}')
    with pytest.raises(ValueError):
        ch.settings(tmp_path)


def test_channel_gemini_network_next_key(desk, monkeypatch):
    import requests
    from unittest.mock import Mock
    from key_rotation import Rotation
    from news_prototype import editorial_preview as p, editorial_store
    ok = Mock(status_code=200)
    ok.json.return_value = {'candidates': [{'finishReason': 'STOP', 'content': {'parts': [{'text': '{}'}]}}]}
    post = Mock(side_effect=[requests.ConnectTimeout('secret'), ok])
    monkeypatch.setattr(requests.Session, 'post', post)
    monkeypatch.setattr(p.time, 'sleep', lambda _: None)
    client = p.FreeModel(desk, key=Rotation(['a', 'b']), model=p.FLASH, provider='gemini',
                         confirmed=True, limits=editorial_store.PROVIDER_LIMITS)
    client.meter = []
    assert client('review', 'JSON', {}) == {}
    assert [s['key_number'] for s in client.meter] == [1, 2]
    assert client.meter[0]['reason'] == 'connect_timeout' and 'secret' not in str(client.meter)


def test_channel_reuse_only_intact_same_revision(desk):
    from news_prototype import editorial_worker as w
    ref = publish(desk, 'lost', 'Новый процессор')
    page = dict(desk.execute('SELECT url, published_at FROM publications WHERE revision=?', (ref,)).fetchone())
    page.update(flags=[], text='Оригинал')
    page['digest'] = w._digest(page)
    for text in ('Оригинал', 'Подмена'):
        pages = {ref: {'error': 'unavailable'}}
        w.local_evidence(desk, [], pages, NOW, {}, {ref: page | dict(text=text)})
        assert ('error' not in pages[ref]) == (text == 'Оригинал')


def test_story_free_text_preserves_technical_safety(desk):
    from news_prototype import editorial_preview as p
    class Writer(FixtureEditor):
        def __call__(self, stage, instructions, data):
            if stage == 'review':
                assert not data['documents']['1']['text'].startswith('[1] ')
                return dict(headline='Заголовок', body='Ссылка https://example.org')
            return super().__call__(stage, instructions, data)
    result = p.preview(desk, 123, now=NOW, day=NOW.date(), slot='morning', model=Writer(),
                       dossiers=demo_sources(desk), assessments=2, reviews=1)
    assert list(result['skipped'].values()) == [['invalid_prose']]


def test_groq_retries_same_batch_on_400(desk, monkeypatch):
    import requests
    from unittest.mock import Mock
    from news_prototype import editorial_preview as p, editorial_store
    bad = Mock(status_code=400)
    bad.json.return_value = {'error': {'code': 'json_validate_failed'}}
    ok = Mock(status_code=200)
    ok.json.return_value = {'choices': [{'finish_reason': 'stop', 'message': {'content': '{}'}}]}
    post = Mock(side_effect=[bad, ok])
    monkeypatch.setattr(requests.Session, 'post', post)
    model = p.FreeModel(desk, key='fixture', provider='groq', confirmed=True,
                        model=p.DIRECT['groq'], limits=editorial_store.PROVIDER_LIMITS)
    assert model('batch', 'JSON', {'entries': {'1': {}}}) == {}
    first, second = [c.kwargs['json'] for c in post.call_args_list]
    assert first['messages'] == second['messages'] and 'response_format' not in second and not model.stopped


def test_search_without_jsonld_still_requires_full_matching_article(desk):
    from news_prototype import editorial_store as store, editorial_worker as w
    src = publish(desk, 'game', 'Видеоигра вышла')
    url = 'https://press.example/article'
    ref = store.record_publication(desk, dict(source_id='extra_search', title='Игра', url=url,
                                   published_at=NOW.isoformat()), observed_at=NOW)
    meta = dict(author='Desk', canonical=url, published_at=NOW.isoformat(), article_markup=True)
    page = dict(url=url, requested=url, resolved=url, declared=url, related=[src],
                text='Подробности о выходе новой игры. ' * 12, published_at=NOW.isoformat(timespec='microseconds'),
                metadata=meta, flags=['verify_search_hit'])
    def check():
        page['digest'] = w._digest(page)
        return w.automatic_decisions(desk, {src: {}, ref: page}, {})
    assert check()[ref]['primary'] is False
    meta['has_structured'] = True
    assert not check()
    meta['has_structured'] = False
    page['text'] += 'Читать далее'
    assert not check()


@pytest.mark.parametrize('failure', ['ok', 'reject', 'timeout'])
def test_manual_channel_delivery(tmp_path, failure):
    import json
    import sqlite3
    from news_prototype import editorial_publish as pub, editorial_channel as ch
    db = sqlite3.connect(':memory:')
    post = dict(headline='Кот', story='Кот\n' + 'я' * 1500 + '\nАвтор пишет: https://t.me/example/12')
    item = dict(event='cat', id=1, topic='science', draft=True, image='art', attachments={'photo1': sample_jpeg()},
                rich_message=dict(blocks=ch.rich_blocks(post, 'photo1')))
    (tmp_path / 'channel-plan.json').write_text(json.dumps(dict(day='test', dry_run=True, items=[item, {'index': []}])))
    sends = []
    def call(method, data, files=None):
        if method == 'getMe':
            return dict(id=1, username='example')
        if method == 'getChat':
            assert data['chat_id'] == '@alcocoola'
            return dict(id=-1001, type='channel', username='alcocoola')
        if method == 'getChatMember':
            return dict(status='administrator', can_post_messages=True)
        assert method == 'sendRichMessage' and data['chat_id'] == -1001 and data['disable_notification'] == 'true'
        blocks = json.loads(data['rich_message'])['blocks']
        assert blocks[0]['text'] == {'type': 'bold', 'text': 'Кот'}
        assert blocks[1]['photo']['media'] == 'attach://image' and files['image'][1][:2] == b'\xff\xd8'
        assert blocks[-1]['text'] == '#Наука' and blocks[-2]['text']['type'] == 'url'
        assert blocks[-2]["text"]["text"] == "Источник"
        sends.append(method)
        if failure == 'timeout':
            raise TimeoutError
        if failure == 'reject':
            raise pub.Rejected(400)
        return dict(chat={'id': -1001}, message_id=44)
    cid = pub.bind(db, call)
    pub.publish(tmp_path, db, call, cid, lambda n: False)
    assert not sends
    if failure == 'ok':
        pub.publish(tmp_path, db, call, cid, bool)
    else:
        with pytest.raises(TimeoutError if failure == 'timeout' else pub.Rejected):
            pub.publish(tmp_path, db, call, cid, bool)
    failure_before, failure = failure, 'ok'
    pub.publish(tmp_path, db, call, cid, bool)
    assert len(sends) == (2 if failure_before == 'reject' else 1)


def test_channel_mobile_layout():
    import base64
    from io import BytesIO
    from PIL import Image
    from news_prototype.editorial_layout import html_body, fit_photo, paragraphs
    line = ('В Steam началась распродажа интересных игр. ' * 12).strip()
    assert ' '.join(paragraphs([line])) == line
    html = html_body([line, 'Редакция тоже купила <игру>.'])
    assert html.count('<p>') >= 3 and html.count('<strong>Steam</strong>') == 1
    assert '<em>Редакция тоже купила &lt;игру&gt;.</em>' in html
    raw = BytesIO()
    Image.new('RGB', (120, 240), 'white').save(raw, format='JPEG')
    fitted = fit_photo(base64.b64encode(raw.getvalue()))
    with Image.open(BytesIO(base64.b64decode(fitted))) as img:
        assert img.size == (240, 240) and img.getpixel((120, 239))[0] > 240


def sample_jpeg():
    from news_prototype.editorial_art import AVATAR, make_thumbnail
    return make_thumbnail(AVATAR.read_bytes())


def test_trial_settings_migrate(tmp_path, monkeypatch, capsys):
    from news_prototype import editorial_env as env
    config = tmp_path / 'config'
    config.mkdir(mode=0o700)
    old = config / 'editorial.json'
    old.write_text('{"GROQ_KEYS":"secret1,secret2"}')
    old.chmod(0o600)
    responses = iter(['', '', '', '', '123', 'a'*32, 'secret3'])
    monkeypatch.setattr(env.getpass, 'getpass', lambda _: next(responses))
    env.setup(tmp_path)
    assert env.read(tmp_path)['GROQ_KEYS'] == 'secret1,secret2'
    assert 'NEWS_ART' not in env.read(tmp_path)
    assert env.accounts(env.read(tmp_path)) == [('a'*32, 'secret3')]
    assert 'secret' not in capsys.readouterr().out
    (tmp_path / '.env').chmod(0o644)
    with pytest.raises(ValueError):
        env.read(tmp_path)


@pytest.mark.asyncio
async def test_artist_budget_and_cache(tmp_path, monkeypatch):
    from unittest.mock import AsyncMock
    from news_prototype import editorial_art as art
    tmp_path = tmp_path / "state"
    monkeypatch.setenv('NEWS_ART_ROOT', str(tmp_path))
    fetch = AsyncMock(return_value=art.AVATAR.read_bytes())
    monkeypatch.setattr(art.image_providers, 'fetch_cloudflare', fetch)
    monkeypatch.setattr(art, 'read', lambda _: dict(CLOUDFLARE_ACCOUNT_ID='a'*32 + ',' + 'b'*32,
                                                  CLOUDFLARE_AI_TOKEN='first,second'))
    artist = art.Artist(tmp_path)
    post = dict(event='test', scene='A penguin emerges from a smartphone.')
    jpeg = await artist.draw(post)
    assert jpeg and await art.Artist(tmp_path).draw(post) == jpeg
    for i in range(8):
        assert await artist.draw(dict(post, event=str(i)))
    assert not await artist.draw(dict(post, event='last'))
    assert artist.reason == 'daily_limit'
    assert fetch.await_count == 9
    assert [c.kwargs['credentials'][1] for c in fetch.await_args_list[:3]] == ['first', 'second', 'first']


def test_owner_preview_isolated(tmp_path, monkeypatch):
    import json
    from news_prototype import editorial_publish as pub, editorial_channel as ch
    root = tmp_path / 'state'
    root.mkdir()
    path = tmp_path / '.env'
    path.write_text('NEWS_OWNER_ID=123\nTELEGRAM_TOKEN=123:' + 'x'*24 + '\n')
    path.chmod(0o600)
    post = dict(headline='Кот', story='Кот\nТекст\nИсточник: https://t.me/example/12')
    item = dict(event='cat', id=1, topic='science', image='none', rich_message=dict(blocks=ch.rich_blocks(post, None)))
    (root / 'channel-plan.json').write_text(json.dumps(dict(day='test', dry_run=True, items=[item])))
    calls = []
    def call(method, data, files=None):
        assert data['chat_id'] == 123
        calls.append(method)
        chat = dict(id=123, type='private')
        return chat if method == 'getChat' else dict(message_id=1, chat=chat)
    monkeypatch.setattr(pub, 'telegram', lambda *_: call)
    monkeypatch.setattr(pub.sys, 'argv', ['news', str(root), 'preview'])
    pub.main()
    assert calls == ['getChat', 'sendRichMessage']
    assert not (root / 'channel-delivery.db').exists()


def test_channel_memory_before_writing(desk, tmp_path):
    import sqlite3
    from news_prototype import editorial_preview as p, editorial_worker as w
    options = dict(now=NOW, day=NOW.date(), slot='morning', model=FixtureEditor(),
                   dossiers=demo_sources(desk), assessments=2, reviews=1)
    post, = p.preview(desk, 123, **options)['posts']
    with sqlite3.connect(tmp_path / 'channel-delivery.db') as journal:
        journal.execute('CREATE TABLE posts(event TEXT PRIMARY KEY,status TEXT,message INTEGER)')
        journal.executemany('INSERT INTO posts VALUES (?,?,?)', [(post['event'], 'sent', 3),
                            ('uncertain', 'unknown', None), ('retry', 'rejected', None)])
    blocked, history = w.channel_memory(tmp_path)
    assert blocked == {post['event'], 'uncertain'} and not history
    paper = p.preview(desk, 123, blocked=blocked, **options)
    assert not paper['posts'] and paper['stats']['channel_skipped'] == 1


def test_alkokula_brief():
    from news_prototype.alkokula_style import question
    assert 'участники' in question('games', 'ModDB: лучшие модификации')
    assert 'называется' in question('github', 'Image resizer')
    assert 'подтверждено' in question('technology', 'Утечка в тестовой среде')


@pytest.mark.asyncio
async def test_intake_exact_card_to_dossier(desk, monkeypatch):
    from collections import Counter
    from news_prototype import editorial_worker as w, editorial_intake as intake, telegram_post
    source = 'https://t.me/stopgamenews/42'
    full = 'https://stopgame.ru/newsdata/321/moddb'
    card = f'''<div class="tgme_widget_message" data-post="stopgamenews/42">
        <div class="tgme_widget_message_text js-message_text">Лучшие модификации ModDB. Пользователи и редакция выбрали победителей по результатам голосования.
        <a href="{full}?utm_source=telegram">Подробнее</a>
        <div class="tgme_widget_message_reply"><a href="https://stopgame.ru/newsdata/666">reply</a></div></div></div>'''
    links = []
    title, text, _ = telegram_post.extract_post_info(card.encode(), 'stopgamenews/42', links=links)
    assert links == [full + '?utm_source=telegram']
    ref = w.editorial_store.record_publication(desk, dict(source_id='stopgame', title=text[:40],
        url=source, published_at=NOW.isoformat()), observed_at=NOW)
    page = dict(url=source, resolved=source, declared=source, text=text, flags=[],
                published_at=NOW.isoformat(timespec='microseconds'),
                metadata=dict(kind='telegram', author='stopgamenews', article_links=links))
    page['digest'] = w._digest(page)
    pages = {ref: page}
    async def fetch(url, *, for_review, redirects):
        assert url == full and for_review and not redirects
        return dict(title='Лучшие модификации ModDB', summary='Игроки выбрали модификацию Маяк. ' * 10,
                    resolved_url=url, metadata=dict(author='Автор', published_at=NOW.isoformat(),
                    canonical=url, article_markup=True))
    monkeypatch.setattr(intake.article_fetch, 'fetch_article', fetch)
    counts = Counter()
    await intake.follow(pages, w.automatic_decisions(desk, pages, {}), NOW, lambda: False, counts,
                        lambda hit, r: w.register_hit(desk, pages, NOW, hit, [r], set()))
    accepted = w.automatic_decisions(desk, pages, {})
    assert len(accepted) == 2 and counts['direct_attempts'] == 1
    groups = [dict(topic='games', reports=[dict(revision=ref, missing='Победители')])]
    assert not w.needs_search(desk, groups, pages, {}, counts)
    assert len(w.linked_dossiers(groups, pages, w.reviewed_documents(pages, accepted))[ref]) == 2
    groups[0]['event_id'] = 'test-stopgame'
    class Editor:
        model = 'fixture'
        def __call__(self, stage, prompt, data):
            number = next(n for n, d in data['documents'].items() if d['url'] == full)
            return dict(headline='ModDB', body='Игроки выбрали модификацию Маяк.',
                        claims={'ModDB winner': {number: ['supports', 1]}})
    docs = w.reviewed_documents(pages, accepted)
    result = w.editorial_preview.preview(desk, 123, now=NOW, day=NOW.date(), slot='morning', model=Editor(),
        prepared=groups, documents=docs, dossiers=w.linked_dossiers(groups, pages, docs), reviews=1)
    assert result['posts'][0]['urls'] == [full]
    assert result['review_trace']['test-stopgame']['writer'] == 'fixture'
    for bad in ['https://stopgame.ru.evil.org/newsdata/123', 'https://127.0.0.1/',
                'https://stopgame.ru/download/setup', 'https://stopgame.ru/newsdata/1?token=secret']:
        page['metadata']['article_links'] = [bad]
        assert not list(intake.links(page))


def test_project_distribution_rejected_before_writer(desk):
    from news_prototype import editorial_worker as w
    url = 'https://github.com/demo/project'
    ref = w.editorial_store.record_publication(desk, dict(source_id='github_new', title='demo/project',
        url=url, published_at=NOW.isoformat()), observed_at=NOW)
    page = dict(url=url, flags=[], published_at=NOW.isoformat(timespec='microseconds'),
                metadata=dict(kind='github', author='demo', readme_sha='a'*40),
                text='Unsigned Windows app. ' * 12)
    page['digest'] = w._digest(page)
    assert ref in w.automatic_decisions(desk, {ref: page}, {})
    page['text'] += '<a href="https://&#x65;xample.org/">download</a> P&#97;ss&zwnj;word for archive: ...'
    page['digest'] = w._digest(page)
    reasons = {}
    assert not w.automatic_decisions(desk, {ref: page}, {}, reasons=reasons)
    assert reasons[ref] == 'suspicious_distribution'


def test_individual_question_and_safe_search(desk):
    from news_prototype import editorial_worker as w, editorial_selection as selection
    ref = publish(desk, 'game', 'Видеоигра Steamgrator для Nintendo')
    result = selection._assessment(dict(score=9, confidence=.9, tags=[], summary='Новинка для игроков',
        reason='Запуск игр', question='Что работает на консоли?', missing='Совместимость',
        search_query='Steamgrator Nintendo'))
    assert result['question'] == 'Что работает на консоли?'
    group = dict(topic='games', reports=[dict(result, revision=ref)])
    assert list(w.search_plan(desk, [group], {ref: {}}, 1)) == ['Steamgrator Nintendo']
    group['reports'][0]['search_query'] = 'Steamgrator secret'
    assert 'secret' not in str(w.search_plan(desk, [group], {ref: {}}, 1))


def test_hourly_confirmed_queue(tmp_path):
    import json
    from news_prototype import editorial_hourly as q
    now = datetime(2026, 12, 30, 6, 45, tzinfo=q.ZONE)
    plan = dict(day='2026-12-30', dry_run=True, items=[dict(event='a', draft=False), dict(index=[]),
                dict(event='b', draft=False), dict(event='c', draft=True)])
    q.write_json(tmp_path / 'channel.json', {'jitter': 0})
    data = q.build(tmp_path, plan, now, lambda i: (i['event'], None, None))
    assert len(data['slots']) == 2
    assert not q.due(tmp_path, now.timestamp())
    q.write_json(tmp_path / 'hourly.json', data)
    first, second = [s['due'] for s in data['slots']]
    assert second-first == 3600 and not q.due(tmp_path, first-1)
    q.write_json(tmp_path / 'channel-plan.json', {})
    pause = tmp_path / 'PAUSE'
    pause.touch()
    assert not q.due(tmp_path, first)
    pause.unlink()
    sent = []
    q.dispatch(tmp_path, *q.due(tmp_path, second), lambda p: sent.append(p) or 1, lambda: second)
    assert sent[0]['items'] == [plan['items'][0]]
    assert not q.due(tmp_path, second + 3599)
    with pytest.raises(TimeoutError):
        q.dispatch(tmp_path, *q.due(tmp_path, second+3600), lambda p: (_ for _ in ()).throw(TimeoutError()), lambda: second+3600)
    with pytest.raises(SystemExit):
        q.due(tmp_path, second+3601)
    assert not q.due(tmp_path, data['stop'])
    q.manage(tmp_path, 'cancel', None)
    assert not q.due(tmp_path, second+3602)


def test_known_feed_uses_dated_registry_without_personal_byline(desk):
    from news_prototype import editorial_worker as w
    url = 'https://www.sciencedaily.com/releases/test.htm'
    title = 'Apollo samples explain ancient oceans'
    ref = w.editorial_store.record_publication(desk, dict(source_id='sciencedaily', title=title,
        url=url, published_at=NOW.isoformat()), observed_at=NOW)
    page = dict(url=url, resolved=url, declared=url, text=(title + ' details.\n') * 26,
                published_at=NOW.isoformat(timespec='microseconds'), metadata={},
                flags=['check_date', 'check_author', 'check_extraction'])
    def check():
        page['digest'] = w._digest(page)
        return w.automatic_decisions(desk, {ref: page}, {})
    assert check()[ref]['primary'] is False
    page['metadata']['restricted'] = True
    assert not check()
    page['metadata'].clear()
    page['resolved'] = 'https://example.org/'
    assert not check()


def test_rdf_news_and_metaphor():
    from news_prototype import news_sources, editorial_selection
    xml = f'''<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://purl.org/rss/1.0/"
    xmlns:dc="http://purl.org/dc/elements/1.1/"><item><title>Science news</title><link>https://www.nature.com/news/42</link>
    <dc:date>{NOW.isoformat()}</dc:date></item></rdf:RDF>'''
    assert news_sources.parse_feed(xml.encode(), 'nature', now=NOW, since=NOW, feeds={'nature': ('Nature','')})
    assert not editorial_selection.medical_claim('Лекарство от багов и профилактика сбоев')
    assert editorial_selection.medical_claim('Лекарство от багов и препарат от гриппа')


def test_paper_jitter_and_punctuation(tmp_path):
    from news_prototype import editorial_channel as channel, editorial_publish as pub
    import json
    cfg = channel.settings(tmp_path)
    gaps = [channel.interval(cfg, '2026-12-30', str(i)) for i in range(40)]
    assert 50 <= min(gaps) < 60 < max(gaps) <= 70
    assert gaps == [channel.interval(cfg, '2026-12-30', str(i)) for i in range(40)]
    post = dict(headline='Нора — робот', story='Нора — робот\nТест – текст.\nИсточник: https://t.me/example/12')
    title, rich, _ = pub.prepare(dict(topic='science', rich_message=dict(blocks=channel.rich_blocks(post, None))))
    assert title == 'Нора - робот' and 'Тест - текст' in rich
    assert json.loads(rich)['blocks'][-2]['text']['url'] == 'https://t.me/example/12'


def test_post_source_uses_actual_channel(desk):
    from news_prototype.editorial_preview import preview
    docs = next(iter(demo_sources(desk).values()))
    ref = next(iter(docs))
    source = 'https://t.me/ulta_games/42'
    docs[ref].update(channel_report=True, primary=False, origin=source)
    result = preview(desk, 123, now=NOW, day=NOW.date(), slot='morning', model=FixtureEditor(),
                     assessments=2, reviews=1, documents={ref: docs[ref]})
    assert result['posts'][0]['urls'] == [source]
    assert 'Источник: ' + source in result['messages'][0]


def test_automatic_story_minimal_contract(desk):
    from news_prototype import editorial_preview as paper
    from unittest.mock import Mock
    docs = next(iter(demo_sources(desk).values()))
    selected = dict(score=8, section='games', tags=['games'], reason='Можно сыграть вместе', summary='Появился кооператив')
    model = Mock(model='fixture', writer='fixture', stopped=False, side_effect=[
        {'1': selected, '2': selected}, dict(headline='Маяк на двоих', body='Теперь играть можно вдвоём.')])
    result = paper.preview(desk, 123, now=NOW, day=NOW.date(), slot='morning', model=model,
                           assessments=1, batch_size=5, reviews=1, documents=docs)
    assert result['posts'][0]['headline'] == 'Маяк на двоих'
    assert 'claims' not in model.call_args.args[1]
    assert 'Источник: https://' in result['messages'][0]


def test_ready_queue_stops_writer_not_editor(desk):
    from news_prototype import editorial_preview as paper
    from unittest.mock import Mock
    docs = next(iter(demo_sources(desk).values()))
    selected = dict(score=8, section='games', tags=['games'], reason='Можно сыграть вместе', summary='Появился кооператив')
    model = Mock(model='fixture', writer='fixture', stopped=False, side_effect=[
        {'1': selected, '2': selected}, dict(headline='Маяк', body='Можно играть вдвоём.')])
    result = paper.preview(desk, 123, now=NOW, day=NOW.date(), slot='morning', model=model,
                           assessments=1, batch_size=5, reviews=15, ready_limit=1, documents=docs)
    assert result['stats']['validated'] == 2 and result['stats']['reviews'] == 1
    assert list(result['skipped'].values()) == [['reserve_full']]


def test_shortlist_reuses_minimal_assessment_without_confidence(desk):
    from news_prototype.editorial_selection import shortlist
    publish(desk, 'one', 'Вышла видеоигра')
    def evaluate(*args):
        return dict(score=9, section='games', tags=['games'], reason='Релиз', summary='Вышла игра')
    options = dict(now=NOW, model='fixture', evaluate=evaluate)
    first, _ = shortlist(desk, **options, budget=1)
    again, stats = shortlist(desk, **options, budget=0)
    assert first and again == first
    assert stats['cached'] == 1 and not stats['attempts']


@pytest.mark.asyncio
async def test_meeting_heroes_one_article_with_background(desk, tmp_path, monkeypatch):
    from news_prototype import editorial_preview as paper, editorial_meeting as meeting, editorial_store
    from unittest.mock import Mock
    groups, docs = [], {}
    for n, (url, title) in enumerate([
        ('https://store.steampowered.com/app/3809850/', 'Heroes of Might and Magic III Remake'),
        ('https://t.me/rozetked/28450', 'Герои III: второй сетевой тест 23–24 января'),
        ('https://ixbt.games/news/old', 'Регистрация на тестирование 15 октября')]):
        ref = editorial_store.record_publication(desk,dict(source_id='wire', url=url,title=title,
                                                 published_at=NOW.isoformat()),observed_at=NOW)
        docs[ref] = dict(url=url,origin=url,author='Источник',text=title,primary=True,full_text=True,
                         published_at=NOW.isoformat(timespec='microseconds'))
        groups.append(dict(event_id=str(n)*64,topic='games',score=8,reports=[dict(revision=ref,summary=title)]))
    steam, news, old = docs
    planner = Mock(return_value={'stories':[dict(lead=2,background=[1])]})
    groups, extras, skipped = meeting.meeting(desk,groups[:2],docs,{steam:{steam:docs[steam],old:docs[old]}},
        [],planner,paper.RULES,lambda g,d:paper.source_problem(desk,g,d))
    assert len(skipped)==1 and len(groups)==1 and planner.call_count==1
    writer = Mock(model='fixture',writer='fixture',stopped=False,
                  return_value=dict(headline='Ещё один ход',body='Второй сетевой тест пройдёт 23–24 января.'))
    result = paper.preview(desk,123,now=NOW,day=NOW.date(),slot='morning',model=writer,
                           prepared=groups,documents=docs,dossiers=extras,reviews=3)
    assert len(result['posts']) == writer.call_count == 1
    assert result['posts'][0]['refs'][0] == news
    assert set(result['posts'][0]['refs']) == set(docs)
    brief = writer.call_args.args[2]
    assert 'второй сетевой тест' in brief['assignment']['occasion']
    assert [d['role'] for d in brief['documents'].values()] == ['lead','background','background']

    from news_prototype import editorial_channel as channel
    from unittest.mock import AsyncMock
    picture = AsyncMock(return_value=('', 'none'))
    monkeypatch.setattr(channel, 'picture', picture)
    await channel.render(tmp_path, result['posts'], {}, NOW, channel.DEFAULTS | {'images':'off'}, lambda: False)
    picture.assert_awaited_once()


def test_meeting_independent_updates_and_conflicts():
    from news_prototype.editorial_meeting import plan
    groups = [dict(event_id=str(i),reports=[dict(revision=str(i))]) for i in range(3)]
    memory = [dict(status='queued',headline='Тест'),dict(status='sent',headline='Анонс')]
    def run(answer):
        return plan(groups,[{str(i):{}} for i in range(3)],memory,answer,lambda g,d:None)
    assert run({}) == ({},{},{})
    changes,_,skip = run(dict(repeat=[[1,1]],update=[[2,2]]))
    assert changes[1]['followup']==memory[1] and skip=={0:'already_covered'}
    for invalid in [dict(stories=[dict(lead=1,same=[2]),dict(lead=2,same=[3])]),
                    dict(repeat=[[1,0]]),dict(update=[[True,2]]),dict(stories=[dict(lead=3,background=[4])])]:
        with pytest.raises(ValueError):
            run(invalid)


def test_translation_cache_numbers_and_language():
    from news_prototype.editorial_translation import translate
    from unittest.mock import Mock
    model = Mock(model='lite',stopped=False,side_effect=[{'text':'Игра на 4 игроков'}, {'text':'Нужны 5 ГБ'}])
    docs = [dict(text='Game for 4 players', discussion=[dict(text='Requires 8 GB')]),
            dict(text='Русская новость'),dict(text='Game for 4 players')]
    stats = translate(docs,model,{})
    assert docs[0]['text']==docs[2]['text']=='Игра на 4 игроков'
    assert docs[1]['text']=='Русская новость' and docs[0]['discussion'][0]['text']=='Requires 8 GB'
    assert stats['translation_hits']==stats['translation_fallback']==1 and model.call_count==2


def test_project_tree_rejects_download_brochure():
    from news_prototype.editorial_worker import project_files
    tree = [dict(type='tree',path='.github'),dict(type='blob',path='README.md'),dict(type='blob',path='Setup.exe')]
    assert not project_files(dict(tree=tree))
    assert project_files(dict(tree=tree+[dict(type='tree',path='src')]))


def test_reader_destination_separate_from_report_and_cached(desk):
    import json
    from news_prototype import editorial_preview as paper, editorial_publish as pub, editorial_channel as ch
    docs = next(iter(demo_sources(desk).values()))
    ref = next(iter(docs))
    channel = 'https://t.me/ulta_games/42'
    target = docs[ref]['url']
    docs[ref].update(channel_report=True, primary=False, origin=channel)
    class Writer(FixtureEditor):
        calls = 0
        def __call__(self, stage, instructions, data):
            result = super().__call__(stage,instructions,data)
            if stage=='review':
                self.calls+=1
                option = next(i for i in data['destinations'] if i['url']==target)
                result['actions'] = [dict(id=option['id'],label='Зажечь маяк')]
            return result
    writer,cache = Writer(),{}
    for _ in range(2):
        result = paper.preview(desk,123,now=NOW,day=NOW.date(),slot='morning',model=writer,
            assessments=2,reviews=1,documents={ref:docs[ref]},review_cache=cache)
        post = result['posts'][0]
        assert post['urls']==[target] and result['evidence'][post['event']]['sources'][ref]==channel
        _,rich,_ = pub.prepare(dict(topic='games',rich_message=dict(blocks=ch.rich_blocks(post,None))))
        assert json.loads(rich)['blocks'][-2]['text']==dict(type='url',url=target,text='Зажечь маяк')
        assert channel not in rich
    assert writer.calls==1


def test_link_selection_ignores_invented_ids_and_downloads():
    from news_prototype import editorial_links as links
    source = 'https://press.example/story'
    game = 'https://game.example/play'
    page = dict(url=source,metadata=dict(article_links=[game+'?utm_source=test',game,
        'https://bad.example/a%2Eexe','https://bad.example/setup.zip','javascript:bad','https://[bad']))
    assert links.outgoing(page)==[game]
    pool = links.choices({'a':dict(url=source,outgoing=[game])},['a'])
    assert links.select(pool,[dict(id=True,label='Играть'),dict(id=3,label='https://bad.example')])=={source:'press.example'}
    assert links.select(pool,[dict(id=2,label='Играть'),dict(id=2,label='Повтор')])=={game:'Играть'}


def test_reader_destination_role_mismatch():
    from news_prototype import editorial_links as links
    repo,site = 'https://github.com/team/demo','https://demo.example/'
    post = 'https://t.me/games/42'
    assert links.align({repo:'Попробовать веб-демо',site:'Изучить код на GitHub'}) == {
        site:'Попробовать веб-демо',repo:'Изучить код на GitHub'}
    assert links.align({post:'Махнуть палочкой в браузере'})=={post:'Открыть пост в Telegram'}
    pool = links.choices({'ref':dict(url=site,origin=post,channel_report=True)},['ref'])
    assert links.select(pool,[dict(id=1,label='Играть')])=={site:'demo.example'}
    assert links.select(pool,[dict(id=2,label='Махнуть палочкой')])=={site:'Махнуть палочкой'}


def test_editorial_clock_uses_novosibirsk_at_year_boundary():
    from news_prototype.editorial_preview import editorial_rules
    before = datetime(2026, 12, 31, 16, 59, tzinfo=timezone.utc)
    after = datetime(2026, 12, 31, 17, 0, tzinfo=timezone.utc)
    assert '2026-12-31' in editorial_rules(before)
    assert '2027-01-01' in editorial_rules(after)
    assert editorial_rules(after) == editorial_rules(after.replace(hour=21))


def test_reader_skyblivion_across_editions(desk, tmp_path):
    import json
    from news_prototype import editorial_meeting as m, editorial_store
    brief = 'Skyblivion: в дневнике объявили дату выхода 20 марта 2027 года.'
    assert m.remember(tmp_path, [dict(event='old', brief=brief), dict(event='draft', brief='Не опубликовано')])
    history = [dict(event=str(i), headline='Новости науки и техники', day='2026-01-02') for i in range(499)]
    history.append(dict(event='old', headline='Сиродил ручной сборки', day='2026-01-01'))
    memory = m.reader_memory(tmp_path, history, NOW)
    groups, docs = [], {}
    for i, title in enumerate(['Skyblivion обрёл дату: 20 марта', 'Skyblivion перенесли на апрель',
                               'Skyblivion: системные требования', 'Skyblivion вышел']):
        ref = editorial_store.record_publication(desk, dict(source_id='wire', url=f'https://example.org/{i}',
            title=title, published_at=NOW.isoformat()), observed_at=NOW)
        docs[ref] = dict(text=title, published_at=NOW.isoformat())
        groups.append(dict(event_id=str(i), topic='games', reports=[dict(revision=ref)]))
    calls = []
    def planner(stage, instructions, data):
        calls.append(stage)
        rows = data['memory']
        assert rows[0]['brief'] == brief and rows[0]['id'] == 1
        assert len(json.dumps(rows, ensure_ascii=False).encode()) <= 4096
        assert 'Не опубликовано' not in str(rows)
        assert 'Что нового'.lower() in instructions.lower()
        return dict(repeat=[[1, 1]], update=[[2, 1]])
    result, _, skipped = m.meeting(desk, groups, docs, {}, memory, planner, '', lambda *_: None)
    assert calls == ['meeting'] and skipped == {'0': ['already_covered']}
    assert [g['event_id'] for g in result] == ['1', '2', '3']
    assert result[0]['followup']['brief'] == brief


def test_reader_queue_midnight_and_cache_failure(tmp_path):
    import json
    from news_prototype import editorial_meeting as m
    def slot(event, state='', delay=600):
        return dict(item=dict(event=event, rich_message=dict(blocks=[dict(text=event)])), state=state,
                    due=NOW.timestamp()-60, delay=delay)
    (tmp_path/'hourly.json').write_text(json.dumps(dict(day='2026-01-01', automatic=True, slots=[
        slot('pending'), slot('expired', delay=60), slot('removed', 'withdrawn'), slot('published', 'sent')])))
    (tmp_path/'reader.db').write_bytes(b'broken cache')
    assert not m.remember(tmp_path, [dict(event='pending', brief='text')])
    assert m.reader_memory(tmp_path, [], NOW) == [dict(status='queued', headline='pending')]
    rows = m.relevant([dict(title='Новости науки', summary='', sources=[])],
                      [dict(status='sent', headline='Новости науки', brief='я'*220) for _ in range(500)])
    assert len(json.dumps(rows, ensure_ascii=False).encode()) <= 4096


def test_reader_brief_cached_not_printed(desk):
    from news_prototype import editorial_preview as p
    class Author(FixtureEditor):
        def __call__(self, stage, instructions, data):
            answer = super().__call__(stage, instructions, data)
            if stage == 'review':
                assert 'reader_fact' in instructions
                answer['reader_fact'] = 'Маяк: два игрока'
            return answer
    cache = {}
    opts = dict(now=NOW, day=NOW.date(), slot='morning', model=Author(), dossiers=demo_sources(desk),
                assessments=2, reviews=1, review_cache=cache)
    for _ in range(2):
        result = p.preview(desk, 123, **opts)
        assert result['posts'][0]['brief'] == 'Маяк: два игрока'
        assert 'Маяк: два игрока' not in str(result['messages'])
    assert result['stats']['review_cache_hits'] == 1


def test_reader_active_stock_crosses_midnight_and_yields_to_confirmed_history(tmp_path):
    import json
    from news_prototype import editorial_meeting as meeting
    midnight = datetime(2026, 1, 1, 17, 0, tzinfo=timezone.utc)  # 00:00 НСК
    event = 'edition-one'
    brief = 'Студия сравнила «Маяк» с «Островом».'
    assert meeting.remember(tmp_path, [dict(event=event, brief=brief)])
    slot = dict(due=midnight.timestamp()-30, delay=60,
                item=dict(event=event, rich_message=dict(blocks=[dict(text='Две игры')])))
    (tmp_path/'hourly.json').write_text(json.dumps(dict(day='2026-01-01', automatic=True, slots=[slot])))
    queued = meeting.reader_memory(tmp_path, [], midnight)
    assert queued == [dict(status='queued', headline='Две игры', brief=brief)]
    history = [dict(day='2026-01-02', event=event, headline='Две игры')]
    assert meeting.reader_memory(tmp_path, history, midnight) == [dict(queued[0], status='sent', day='2026-01-02')]


def test_writer_separates_old_status_from_fresh_comparison(desk):
    from news_prototype import editorial_preview as paper
    from unittest.mock import Mock
    sources = demo_sources(desk)
    docs = next(iter(sources.values()))
    comparison = 'Студия сравнила «Маяк» с «Островом».'
    old = dict(status='sent', headline='В ожидании', brief='Остров ещё не вышел.')
    group = dict(event_id='f'*64, topic='games', score=8, followup=old,
                 reports=[dict(revision=ref) for ref in docs])
    # Observe the actual model boundary; don't give the fixture a ready-made correct article.
    writer = Mock(model='fixture', writer='fixture', stopped=False, return_value={})
    cache = {}
    for text in (comparison, comparison+' «Остров» вышел вчера.'):
        for source in docs.values():
            source['text'] = text
        result = paper.preview(desk, 123, now=NOW, day=NOW.date(), slot='morning', prepared=[group],
                               documents=docs, model=writer, reviews=1, review_cache=cache)
        stage, prompt, data = writer.call_args.args
        assert stage == 'review' and data['prior_headline'] == old
        assert 'не источник фактов' in prompt and 'Сравнение не устанавливает статус релиза' in prompt
        assert {page['text'] for page in data['documents'].values()} == {text}
        assert result['posts'] == [] and result['skipped'][group['event_id']] == ['insufficient_facts']
    assert writer.call_count == 2


def test_radar_private_review_replay_and_receipt(desk, tmp_path):
    import sqlite3
    from contextlib import closing
    from expertlab import cards, cards_seed, news_radar
    from news_prototype import editorial_preview as p

    quote = 'Для персонажей добавили скелетную анимацию.'
    dossiers = demo_sources(desk)
    for doc in next(iter(dossiers.values())).values():
        doc['text'] += ' ' + quote
    calls = []

    class Writer(FixtureEditor):
        def __call__(self, stage, instructions, data):
            reply = super().__call__(stage, instructions, data)
            if stage == 'review':
                calls.append(instructions)
                if 'radar' in instructions:
                    reply['radar'] = dict(doc='1', topic='motion', kind='method',
                                          fact=quote)
            return reply

    cache = {}
    opts = dict(now=NOW, day=NOW.date(), slot='morning', model=Writer(), dossiers=dossiers,
                assessments=2, reviews=1, review_cache=cache)
    control = p.preview(desk, 123, **opts)
    trial = news_radar.Trial(tmp_path/'radar.db')
    result = trial.preview(desk, 123, **opts)
    assert result['posts'] == control['posts'] and result['messages'] == control['messages']
    assert 'radar' not in str(result) and 'radar' not in str(cache)
    assert p.preview(desk, 123, radar=trial, **opts)['stats']['review_cache_hits'] == 1
    assert len(calls) == 2 and 'radar' not in calls[0] and calls[1].endswith(news_radar.PROMPT)
    event = result['posts'][0]['event']
    receipts = tmp_path/'channel-delivery.db'
    path = tmp_path/'cards.sqlite'
    cards.registry(path, dict(op='seed'), cards_seed.inventory())
    snapshot = cards.registry(path, dict(op='export'))
    with closing(sqlite3.connect(receipts)) as db:
        db.executescript('CREATE TABLE posts(event,status,message); CREATE TABLE headlines(event,headline);')
        for status, title in [('delegated', True), ('unknown', True), ('rejected', True), ('sent', False), ('sent', True)]:
            with db:
                db.execute('DELETE FROM posts')
                db.execute('DELETE FROM headlines')
                db.execute('INSERT INTO posts VALUES (?,?,?)', (event,status,101))
                db.execute('INSERT INTO headlines VALUES (?,?)', (event,result['posts'][0]['headline'] if title else 'old'))
            trial.reconcile(receipts, snapshot)
            assert len(trial.findings()) == int(status == 'sent' and title)
    trial.stage(result)
    trial.reconcile(receipts, snapshot)
    finding, = trial.findings()
    assert finding['number'] == 'Р-0001' and 10 in finding['targets'] and finding['message'] == 101
    assert finding['interest'] == 'direct'
    assert finding['status'] == 'unverified' and cards.registry(path, dict(op='export')) == snapshot


def test_radar_failure_does_not_retry_or_hide_article(desk):
    from news_prototype import editorial_preview as p
    class Broken:
        prompt = ' radar'

        def capture(self, *args):
            raise OSError('no space')
    result = p.preview(desk, 123, now=NOW, day=NOW.date(), slot='morning', model=FixtureEditor(),
                       dossiers=demo_sources(desk), assessments=2, reviews=1, radar=Broken())
    assert result['posts'] and result['stats']['reviews'] == result['stats']['radar_errors'] == 1


def test_radar_method_without_named_hints_and_untrusted_output():
    from expertlab import news_radar as r, cards_seed
    current = {n: dict(card=c) for n,c in enumerate(cards_seed.inventory(),1) if n < 65}
    for topic, fact, target in [('motion','Объём вытачивается по контурам восьми проекций',10),
                                ('discovery','Автоматически находит новые сервисы и проверяет квоты',11)]:
        docs = {'1':dict(url='https://example.org/repo', text=fact)}
        suggestion = dict(doc='1', topic=topic, kind='method', fact=fact)
        assert r.extract(suggestion, docs)['kind'] == 'method'
        assert target in r.match(topic, current)
        assert r.interest(suggestion, [target], current) == 'direct'
        assert r.interest(dict(kind='risk'), [target], current) == 'risk'
        assert r.interest(suggestion, [61], current) == 'watch'
        current[target]['card']['status'] = 'done'
        assert target not in r.match(topic, current)
        for patch in (dict(doc=True),dict(doc='2'),dict(topic='other'),dict(kind='execute'),
                      dict(fact='Отсутствующий в источнике факт'),dict(priority='high'),dict(targets=[71])):
            assert r.extract(suggestion | patch, docs) is None
        assert r.extract(suggestion, {'1':dict(url='file:///tmp/sample', text=fact)}) is None
        unrelated = 'Сегодня состоится футбольный матч'
        assert r.extract(suggestion | dict(fact=unrelated), {'1':dict(text=unrelated)}) is None


@pytest.mark.asyncio
async def test_private_artist_isolated_budget(tmp_path, monkeypatch):
    from unittest.mock import AsyncMock
    from news_prototype import editorial_art as art
    state = tmp_path / 'state'
    private = tmp_path / 'artist-private'
    private.mkdir()
    monkeypatch.setattr(art, '__file__', str(tmp_path/'artist.test/news_prototype/editorial_art.py'))
    monkeypatch.setenv('NEWS_ART_ROOT', str(state))
    (private/'limit').write_text('48')
    env = private/'.env'
    env.write_text('CLOUDFLARE_ACCOUNT_ID='+'a'*32+'\nCLOUDFLARE_AI_TOKEN=dedicated')
    env.chmod(0o600)
    fetch = AsyncMock(return_value=art.AVATAR.read_bytes())
    monkeypatch.setattr(art.image_providers, 'fetch_cloudflare', fetch)
    artist = art.Artist(state)
    post = dict(event='first', scene='A penguin emerges from a smartphone.')
    for i in range(48):
        assert await artist.draw(dict(post, event=str(i)))
    assert not await artist.draw(post) and artist.reason == 'daily_limit'
    assert fetch.await_count == 48 and fetch.await_args.kwargs['credentials'][1] == 'dedicated'
    env.unlink()
    assert artist.budget() == 48
    with pytest.raises(ValueError):
        artist.select_account(artist.folder)
