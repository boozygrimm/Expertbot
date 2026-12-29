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
    assert {r['topic'] for r in selected} == set(PROFILES)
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
