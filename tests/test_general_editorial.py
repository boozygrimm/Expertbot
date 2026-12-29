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
    assert stats['attempts'] == 7 and stats['filtered'] == 2 and stats['below_threshold'] == 1
    assert {r['topic'] for r in selected} == set(PROFILES) - {'github'}
    assert sorted(len(g['reports']) for g in selected if g['topic'] == 'games') == [1, 2]
    again, stats = shortlist(desk, **options, per_topic=1)
    assert stats['cached'] == 7 and not stats['attempts'] and len(again) == 4
    assert not shortlist(desk, **(options | {'model': 'new'}))[0]


def test_shortlist_invalid_results_cost_budget_not_cached(desk):
    from news_prototype.editorial_selection import shortlist
    publish(desk, '1', 'Мем недели')
    publish(desk, '2', 'Мем дня')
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
    assert check()['problems'] == ['insufficient_corroboration']
    docs[b]['origin'] = docs[b]['url']
    assert 'contradiction' in check(stance='contradicts')['problems']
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


def test_humor_needs_original_context_not_a_second_reprint(desk):
    from news_prototype.editorial_selection import shortlist, review_candidate
    ref = publish(desk, 'joke', 'Мем дня')
    groups, _ = shortlist(desk, now=NOW, model='fixture', evaluate=rate, budget=1)
    doc = dict(url='https://example.org/joke', origin='https://example.org/joke', primary=True,
               full_text=True, author='Комик', text='Сатирический комикс', published_at=NOW.isoformat(timespec='microseconds'))
    def review():
        return review_candidate(desk, 123, groups[0], documents={ref: doc},
            claims={'Комик опубликовал шутку': {ref: ('supports', 'Сатирический комикс')}},
            background='Контекст шутки', impact='Реакция читателей')
    assert not review()['problems']
    doc['primary'] = False
    assert review()['problems'] == ['missing_primary']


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
    publish(desk, 'one', 'Мем недели')
    def reserve():
        return reserve_usage(desk, 'org', limits={86400: (2, 200)}, units=100, now=NOW)
    def timeout(*args):
        raise TimeoutError
    options = dict(now=NOW, model='fixture', budget=3, reserve=reserve)
    assert shortlist(desk, evaluate=timeout, **options)[1]['failed'] == 1
    assert shortlist(desk, evaluate=rate, **options)[1]['attempts'] == 1
    publish(desk, 'two', 'Мем дня')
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
                'background': 'Раньше в демонстрационной версии был только одиночный режим.',
                'impact': 'Теперь головоломки можно проходить вдвоём.', 'material_update': False}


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
    assert 'Утренняя газета' in message and 'Игры' in message and 'Что дальше' in message
    assert 'https://studio.example/release' in message and 'https://press.example/release' in message
    assert result['stats']['included'] == 1
    assert not preview(desk, 123, **options)['messages']
    options['slot'] = 'evening'
    assert 'Вечерняя' in preview(desk, 123, reviews=1, **options)['messages'][0]
    next(iter(options['dossiers'].values()))[next(iter(options['dossiers']))]['text'] = 'Нет цитаты'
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
    # Simulate an already delivered morning issue solely in this in-memory fixture.
    store.record_event(desk, event, expected_version=0, headline='Маяк', topic='games', recorded_at=NOW,
        revisions=list(docs), claims={'В одной партии теперь могут участвовать два игрока.':
                                    {ref: 'supports' for ref in docs}})
    issue = store.save_edition(desk, 123, NOW.date(), 'morning', [{'body': 'Маяк', 'events': [(event, 1)]}])
    store.finish_part(desk, 123, store.claim_part(desk, 123, issue)['attempt'], 'sent', 1)
    result = preview(desk, 123, model=FixtureEditor(), **options)
    assert result['messages'] == [] and result['skipped'][event] == ['no_material_change']

    class Update(FixtureEditor):
        def __call__(self, stage, instructions, data):
            assert data['previous']
            return dict(headline='В «Маяке» исправили сбой при сохранении', material_update=True,
                        background='Утром вышел совместный режим.', impact='Можно продолжить игру после перерыва.',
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
    # A new dossier with no support from the old articles must not silently cite them.
    docs.update(additions)
    assert not preview(desk, 123, model=Update(), **options)['messages']

    class WithContext(Update):
        def __call__(self, stage, instructions, data):
            result = super().__call__(stage, instructions, data)
            old, new = {}, {}
            for number, doc in data['documents'].items():
                if doc['url'].endswith('/fix'):
                    new[number] = ['supports', 'прогресс второго игрока сохраняется']
                else:
                    old[number] = ['supports', 'два игрока']
            result['claims'] = {data['previous'][0]: old, next(iter(result['claims'])): new}
            return result
    result = preview(desk, 123, model=WithContext(), **options)
    assert 'сбой при сохранении' in result['messages'][0]
    assert 'В одной партии' not in result['messages'][0]
    assert store.last_delivered(desk, 123, event)['version'] == 1
