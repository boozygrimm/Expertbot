"""Offline editorial shortlist. No provider, fetching, delivery or automatic approval.

The evaluator proposes a subject/action/occurrence identity, never just a product.
A separate reviewer must check the complete source texts and their provenance.
"""
from collections import Counter, defaultdict, deque
from datetime import timedelta, timezone
import hashlib
import json
import re
from urllib.parse import urlsplit

from news_prototype import editorial_store, general_editorial, editorial_reserve

INTEREST = ('Сначала определи section по главному событию: science, technology, ai, github, games или skip. '
            'Входной topic лишь подсказка. Политика, дипломатия, военные сводки, заявления о применении оружия, реклама и чужие темы - skip независимо от важности. '
            'Если главное - само открытие или технология, а не конфликт, выбирай профиль по сути разработки. '
            'Укажи hook: discovery (необычная находка), useful (конкретное удобство), play (возможность сыграть, мод, плейтест), '
            'curiosity (любопытная деталь) или none (нет конкретной причины). Неизвестную лицензию вынеси в missing, не штрафуй за неё. '
            'Редактор любознательного читателя, не деловой сводки. Семь баллов и выше, если есть хотя бы одна ясная причина рассказать. '
            'Интересно знать, даже если никогда не воспользуешься. Не снижай за узкую аудиторию, отсутствие фундаментальности или масштаба. '
            'В identity называй конкретный продукт, а не страну или «стартап». '
            'В tags при необходимости добавь один тег web:release, web:study, web:test, web:origin или web:date '
            'или history:название (точное название из заголовка для предыстории). Если всё ясно, не добавляй. '
            'Достаточно одной сильной причины читать: польза, научное открытие, курьёз, приватность, '
            'необычное решение, влияние или юмор. В reason объясни конкретный интерес, а не достоверность. '
            'Перед тобой лишь анонсы: не утверждай, что документы изучены, факты проверены или проект зрелый. ')

PROFILES = {
    'github': 'Ищи находки и занятные самоделки независимо от числа звёзд. README отражает слова автора, а не испытания. Назови owner/repo, назначение, аудиторию, лицензию и зрелость, если они подтверждены. '
              'Различай новый проект и релиз. Укажи задачу и кому полезен. Узкая аудитория не недостаток. Различай обнаружение, мониторинг и блокировку. Не запускай код.',
    'science': 'Цени удивительные эксперименты и открытия, а не рядовые контракты и назначения. Не давай медицинских советов и не выдавай опыт за лечение. Объясни результат без жаргона. Оцени метод, выборку и ограничения. Не путай корреляцию с причиной, животных с людьми.',
    'technology': 'Обрати внимание на полезные утилиты и неожиданные применения старых вещей. Необычный технологический курьёз интересен и без последствий для рынка. Отличай анонс и демонстрацию от релиза. Для краткого сообщения об утечке или взломе запроси web:origin для поиска уведомления компании.',
    'ai': 'Любопытные возможности моделей и агентов, локальный запуск, открытые веса, бесплатные API и квоты, голос, изображения, видео, необычные эксперименты и провалы. Отличай демонстрацию от доступного продукта. Бренд, рекорд теста и инвестиции сами по себе не повод.',
    'games': 'Оцени глазами игрока. Плейтест любимой классики, кооператив для друзей и многолетняя фанатская работа достойны внимания сами по себе. Ностальгия, необычная механика, мод, раздача или открытие теста могут быть интересны и узкой аудитории. Проверь версию, платформы, дату выхода и изменения для игроков. Отличай слухи от патчноута.',
}
ROUTES = {'space': 'science', 'nature': 'science', 'health': 'science',
          'internet': 'technology'}


def _text(value, limit):
    if not isinstance(value, str) or not value.strip() or len(value) > limit:
        raise ValueError('Неверное текстовое поле')
    return ' '.join(value.split())


def _profile(row):
    for field in ('title', 'summary'):
        text = row[field]
        if (general_editorial.assess(text)['defer_reason'] or general_editorial.political_signal({'title': text})
                or general_editorial.sport_signal({'title': text})):
            return None
    if re.search(r'(?i)\bперехват\w*\s+(?:\w+\s+){0,2}ракет\w*\s+над\b', row['title']):
        return None
    url = urlsplit(row['url'])
    hints = row['hints'].split(',')
    title = row['title']
    if re.search(r'(?i)нейро(?:нк|сет)|\b(?:ии|ai|llms?|chatgpt|gemini|tinyasr|iterxai|claude|openai|gpt|deepseek)\b|искусственн\w* интеллект', title):
        if re.search(r'(?i)уч[её]ные|обнаружили|discovered|researchers', title) and 'science' in hints:
            return 'science'
        if re.search(r'(?i)игровой патч|игр[аеы]\b|gameplay|game update', title) and 'games' in hints:
            return 'games'
        return 'ai'
    if url.hostname == 'github.com' and ('github' in row['hints'].split(',')
            or re.fullmatch(r'/[\w-]+/[\w.-]+', url.path)):
        return 'github'
    assessment = general_editorial.assess(row['title'] + ' ' + row['summary'])
    topics = assessment['topics'] if assessment['basis'] == 'headline' else row['hints'].split(',')
    if 'ai' in hints and not set(topics).intersection({'games', 'science'}):
        return 'ai'
    matches = {ROUTES.get(t, t) for t in topics} & PROFILES.keys()
    return matches.pop() if len(matches) == 1 else None


def _event_identity(identity, title):
    if not identity:
        return None
    subject, action, episode = identity
    if action in {'выпуск', 'релиз', 'released', 'launch', 'вышла', 'release'}:
        action = 'release'
    episode = re.sub(r'^(?:версия|version|v)\s*(?=\d)', '', episode)
    # A model may give two releases the same episode. Never erase explicit versions.
    versions = sorted(set(re.findall(r'(?i)(?<![\w.])(?:v)?(\d+\.\d+(?:\.\d+)*(?:-[a-z]+\d*)?)(?![\w.])', title)))
    if versions and versions != [episode]:
        episode += ' | ' + ','.join(versions)
    return [subject, action, episode]


class BatchError(ValueError):
    """Static diagnostics only; never expose untrusted provider content in counters."""


def _field(value, maximum, name):
    try:
        return _text(value, maximum)
    except ValueError as exc:
        raise BatchError(name) from exc


def readable_summary(text):
    return (bool(re.search('[а-яё]{2}', text, re.I)) and not re.search(
        r'\b(проверк|проверя|позволя|предоставля)\w*\b(?:\W+\w+){0,2}\W+\1\w*\b', text, re.I))


def _assessment(data):
    if not isinstance(data, dict):
        raise BatchError('assessment_shape')
    for key, maximum in [('score', 10), ('confidence', 1)]:
        if type(data.get(key)) not in (int, float) or not 0 <= data[key] <= maximum:
            raise BatchError(key)
    tags = data.get('tags')
    if not isinstance(tags, list) or len(tags) > 10:
        raise BatchError('tags')
    identity = data.get('identity')
    if identity is not None:
        if not isinstance(identity, list) or len(identity) != 3:
            raise BatchError('identity')
        identity = [_field(x, 120, 'identity').casefold() for x in identity]
    brief = {}
    for field, allowed in [('section', (*PROFILES, 'skip')),
                           ('hook', ('discovery', 'useful', 'play', 'curiosity', 'none'))]:
        if field in data:
            if data[field] not in allowed:
                raise BatchError(field)
            brief[field] = data[field]
    for key, limit in [('question', 200), ('missing', 140), ('search_query', 120)]:
        value = data.get(key)
        if isinstance(value, str) and 0 < len(value.strip()) <= limit and '://' not in value:
            brief[key] = ' '.join(value.split())
    return dict(**brief, score=data['score'], confidence=data['confidence'], identity=identity,
                tags=[_field(t, 60, 'tags') for t in tags], summary=_field(data.get('summary'), 1000, 'summary'),
                reason=_field(data.get('reason'), 500, 'reason'))


def shortlist(db, *, now, model, evaluate, budget=0, threshold=7, per_topic=5, limit=20, reserve=None,
              batch_size=1, stopped=None, owner=None, resilient=False, blocked=(), shelf=1, decisions=None):
    """Budget counts calls, not rows. In batch mode evaluate takes a list of triples."""
    if type(batch_size) is not int or not 1 <= batch_size <= 5:
        raise ValueError('Размер пакета от 1 до 5')
    if now.utcoffset() is None or type(budget) is not int or budget < 0 or not 0 <= threshold <= 10:
        raise ValueError('Неверное окно, бюджет или порог')
    if type(per_topic) is not int or type(limit) is not int or not 1 <= per_topic <= 20 or not 1 <= limit <= 32:
        raise ValueError('Неверная квота')
    model = _text(model, 120)
    now = now.astimezone(timezone.utc)
    bounds = [(now - timedelta(days=1)).isoformat(timespec='microseconds'), now.isoformat(timespec='microseconds')]
    if type(shelf) is not int or not 1 <= shelf <= 7:
        raise ValueError('Неверный срок резерва')
    oldest = (now - timedelta(days=shelf)).isoformat(timespec='microseconds')
    rows = db.execute('''
        WITH ranked AS (
            SELECT p.*, row_number() OVER (PARTITION BY url ORDER BY first_seen_at DESC, revision) AS n
            FROM publications p WHERE published_at BETWEEN ? AND ? AND first_seen_at<=?
              AND EXISTS (SELECT 1 FROM publication_sources ps
                          WHERE ps.revision=p.revision AND ps.source_id!='extra_search')
        )
        SELECT r.*, coalesce(group_concat(DISTINCT s.topic_hint),'') AS hints,
               max(ps.source_id IN ('exploitex','ulta_games','trend_daily','trend_weekly')
                   OR ps.source_id GLOB 'reddit_*') AS discovery
        FROM ranked r JOIN publication_sources ps USING(revision) LEFT JOIN source_status s USING(source_id)
        WHERE n=1 GROUP BY r.revision
        HAVING r.published_at>=? OR r.url GLOB 'https://github.com/*/*' OR max(ps.source_id IN ('github_new','trend_daily','trend_weekly','reddit_opensource','reddit_selfhosted'))
        ORDER BY r.published_at DESC, r.revision
    ''', (oldest, bounds[1], bounds[1], bounds[0])).fetchall()
    stats = Counter()
    groups = defaultdict(list)
    pending = defaultdict(deque)
    assessed = []
    discoveries = defaultdict(deque)
    if decisions is None:
        decisions = {}
    holds = dict(db.execute('SELECT revision,reason FROM editorial_holds WHERE until_at>?', (now.timestamp(),)))
    for row in rows:
        ref = row['revision']
        decisions[ref] = holds.get(ref, 'filtered')
        if ref in holds:
            stats['held_' + holds[row['revision']]] += 1
            continue
        topic = _profile(row)
        if not topic:
            stats['filtered'] += 1
            continue
        decisions[ref] = 'deferred'
        profile = hashlib.sha256((INTEREST + topic + PROFILES[topic]).encode()).hexdigest()
        key = (ref, profile, model)
        cached = db.execute('SELECT result FROM assessments WHERE revision=? AND profile=? AND model=?', key).fetchone()
        if cached:
            assessed.append((row, topic, _assessment(json.loads(cached[0]))))
            stats['cached'] += 1
        else:
            target = discoveries if row['discovery'] else pending
            target[topic].append((row, key))
    editorial_reserve.interleave(pending, discoveries)
    # Interleave profiles before spending a small call budget on the newest rows.
    queue = deque()
    while any(pending.values()):
        for topic, items in pending.items():
            if items:
                row, key = items.popleft()
                queue.append((row, topic, key))
    while queue:
        if stats['attempts'] >= budget or (stopped and stopped()):
            stats['deferred'] += len(queue)
            break
        if reserve is not None and not reserve():
            stats['quota_blocked'] += len(queue)
            break
        batch = [queue.popleft() for _ in range(min(batch_size, len(queue)))]
        for row, _, _ in batch:
            decisions[row['revision']] = 'assessment_failed'
        inputs = [(dict(row), topic, PROFILES[topic]) for row, topic, _ in batch]
        stats['attempts'] += 1
        try:
            raw = [evaluate(*inputs[0])] if batch_size == 1 else evaluate(inputs)
            if not isinstance(raw, list) or len(raw) != len(batch):
                raise ValueError('Неверное число оценок')
            results = []
            for value in raw:
                try:
                    results.append(_assessment(value))
                except BatchError as exc:
                    if not resilient:
                        raise
                    stats['invalid_' + str(exc)] += 1
                    stats['invalid_rows'] += 1
                    results.append(None)  # preserve the mapping to verified response IDs
        except BatchError as exc:
            stats['failed'] += 1
            stats['invalid_' + str(exc)] += 1
            if resilient:
                continue
            stats['deferred'] += len(queue)
            break
        except (ValueError, OSError):
            stats['failed'] += 1
            continue
        stats['validated'] += sum(r is not None for r in results)
        with db:
            for (row, topic, key), result in zip(batch, results):
                if result is None:
                    continue
                db.execute('INSERT INTO assessments(revision, profile, model, result) VALUES (?,?,?,?) '
                           'ON CONFLICT DO NOTHING', (*key, json.dumps(result, ensure_ascii=False)))
                assessed.append((row, topic, result))
    for row, topic, result in assessed:
        ref = row['revision']
        topic = result.get('section', topic)
        if topic == 'skip' or re.search(r'(?i)^(?:политическ|геополитическ|дипломатическ)\w*\s+(?:важност|значимост)|^военная сводка', result['reason']):
            decisions[ref] = 'off_topic'
            stats['off_topic'] += 1
            continue
        # Preserve raw assessments in SQLite. A concrete reader benefit can clear
        # the normal bar, but never override a stricter owner threshold.
        if (result.get('hook', 'none') != 'none' and result['score'] in (5, 6)
                and result['confidence'] >= 0.8 and result.get('section') in PROFILES):
            result = result | {'raw_score': result['score'], 'score': 7}
            stats['reader_interest'] += 1
        decisions[ref] = 'language_or_repetition'
        if not readable_summary(result['summary']):
            stats['language_or_repetition'] += 1
            continue
        identity = result['identity'] if result['confidence'] >= 0.8 else None
        if identity:
            identity = [editorial_reserve.identity(identity[0], row['url']), *identity[1:]]
        # Preserve pre-split channel IDs for stories previously filed under technology.
        group = ['technology' if topic == 'ai' else topic, _event_identity(identity, row['title']) or ref]
        if topic == 'github' or (topic == 'ai' and row['url'].startswith('https://github.com/')):
            # Even a confident model can label two different projects simply "v1".
            group = ['github', row['url']]
        event_id = hashlib.sha256(json.dumps(group, ensure_ascii=False).encode()).hexdigest()
        decisions[ref] = 'ordered_reserve'
        groups[event_id].append(result | {'revision': ref, 'topic': topic, 'url': row['url']})
    candidates = []
    for event_id, reports in groups.items():
        if event_id in blocked:
            decisions.update((r['revision'], 'channel_skipped') for r in reports)
            stats['channel_skipped'] += 1
            continue
        reports.sort(key=lambda x: (-x['score'], -x['confidence'], x['revision']))
        best = reports[0]
        if best['score'] < threshold:
            decisions.update((r['revision'], 'below_threshold') for r in reports)
            stats['below_threshold'] += 1
            continue
        candidates.append(dict(event_id=event_id, topic=best['topic'], score=best['score'], reports=reports))
    counts = Counter()
    selected = []

    def priority(group):
        key = group['event_id']
        old = False
        if owner is not None:
            prior = editorial_store.last_delivered(db, owner, key)
            old = editorial_store.unresolved_delivery(db, owner, key)
            if prior and not old:
                previous = editorial_store.read_event(db, key, prior['version'])
                old = all(r['revision'] in previous['revisions'] for r in group['reports'])
        # Keep old groups eligible for new supporting documents, but not at the expense of new stories.
        return old, -group['score'], key

    # Interleave sections again before the smaller per-story review budget is spent.
    ranked = ((priority(group), group) for group in candidates)
    for rank, group in sorted(ranked, key=lambda pair: pair[0]):
        topic = group['topic']
        if counts[topic] < per_topic:
            selected.append((rank[0], counts[topic], rank[1:], group))
            counts[topic] += 1
    chosen = [item[-1] for item in sorted(selected)[:limit]]
    decisions.update((r['revision'], 'selected') for group in chosen for r in group['reports'])
    return chosen, stats


def validate_documents(db, candidate, documents):
    """Reject incomplete or unrelated metadata before sending a dossier for review."""
    from news_prototype.owner_discovery import canonical_url
    refs = {r['revision'] for r in candidate['reports']}
    if not refs.intersection(documents):
        raise ValueError('Неполное досье')
    sources = {}
    for ref, doc in documents.items():
        row = db.execute('SELECT url, published_at FROM publications WHERE revision=?', (ref,)).fetchone()
        if not row or row['published_at'] != doc.get('published_at') or row['url'] != doc.get('url'):
            raise ValueError('Неизвестная версия или несовпадение даты и адреса')
        _text(doc.get('author'), 300)
        text = _text(doc.get('text'), 100000)
        if doc.get('full_text') is not True or type(doc.get('primary')) is not bool:
            raise ValueError('Нужен полный материал и его происхождение')
        origin = canonical_url(doc['origin'])
        if doc['primary'] and origin != row['url']:
            raise ValueError('Для первоисточника нужна его собственная публикация')
        sources[ref] = (urlsplit(origin).hostname.removeprefix('www.'), text, doc['primary'])
    for ref, doc in documents.items():
        for original in doc.get('mirrors', ()):
            if original in sources:
                sources[original] = (sources[ref][0], *sources[original][1:])
    return sources


def _different_reports(host_a, text_a, host_b, text_b):
    """Reject shared upstream hosts and near-verbatim syndication, not prove independence."""
    if (host_a == host_b or host_a.endswith('.' + host_b) or host_b.endswith('.' + host_a)):
        return False
    a, b = (re.findall(r'\w+', text.casefold()) for text in (text_a, text_b))
    if not a or not b or a == b:
        return False
    if min(len(a), len(b)) < 25:
        return True
    left, right = ({tuple(words[i:i+5]) for i in range(len(words)-4)} for words in (a, b))
    return len(left & right) < 0.8 * min(len(left), len(right))


def medical_claim(text):
    text = re.sub(r'(?i)\b(?:лекарство от (?:багов|скуки|рутины|тормозов)|профилактик\w* (?:сбоев|ошибок|утечек)|диагноз проекта)\b', '', text)
    return bool(re.search(r'(?i)\b(?:лечени|лечит|вылеч|дозиров|вакцин|препарат|смертност|пациент|'
                          r'терапи|лекарств|исцеля|излеч|прививк|антибиотик|профилактик|диагноз)\w*', text))


def review_candidate(db, owner, candidate, *, documents, claims, background, impact, material_update=False, article=""):
    """Preflight an editor's dossier. Matching quotes do not prove their interpretation.

    documents maps publication revisions to full text, verified upstream origin URL,
    author, date and a primary-source flag. claims maps statements to revision ->
    (stance, verbatim excerpt). No text is ever fetched by this function.
    """
    if not claims:
        raise ValueError('Нет утверждений')
    sources = validate_documents(db, candidate, documents)
    problems = set()
    caveats = set()
    disputed = []
    positions = {}
    for statement, evidence in claims.items():
        statement = _text(statement, 2000)
        if statement in positions:
            raise ValueError('Повтор утверждения')
        positions[statement] = {}
        supporting = []
        for ref, citation in evidence.items():
            if not isinstance(citation, (tuple, list)) or len(citation) != 2:
                raise ValueError('Нужны позиция и цитата')
            stance, quote = citation
            if ref not in sources or stance not in ('supports', 'contradicts'):
                raise ValueError('Неверная ссылка или позиция')
            origin, text, primary = sources[ref]
            if _text(quote, 2000) not in text:
                raise ValueError('Цитата отсутствует в материале')
            positions[statement][ref] = stance
            if stance == 'supports':
                supporting.append((origin, text, primary))
        if not supporting:
            problems.add('unsupported_claim')
            continue
        different = any(_different_reports(x, a, y, b) for x, a, _ in supporting for y, b, _ in supporting)
        contested = 'contradicts' in positions[statement].values()
        if contested:
            disputed.append(statement)
        if not different:
            caveats.add('single_account')
        if not any(primary for _, _, primary in supporting):
            caveats.add('reported')
        # Health claims require more than attribution, even in a non-science section.
        if medical_claim(article) or medical_claim(statement) or medical_claim(background or '') or medical_claim(impact or ''):
            if contested or not any(primary and _different_reports(x, a, y, b)
                                    for x, a, primary in supporting for y, b, _ in supporting):
                problems.add('medical_evidence')
    cited = {ref for evidence in positions.values() for ref in evidence}
    if cited != set(sources):
        problems.add('unassessed_sources')
    prior = editorial_store.last_delivered(db, owner, candidate['event_id'])
    if prior:
        old = editorial_store.read_event(db, candidate['event_id'], prior['version'])
        if not set(positions).difference(old['claims']) or material_update is not True:
            problems.add('no_material_change')
    return dict(event_id=candidate['event_id'], topic=candidate['topic'], revisions=sorted(sources),
                claims=positions, caveats=sorted(caveats), disputed=disputed,
                background=_text(background, 2000) if background else '', impact=_text(impact, 2000) if impact else '',
                problems=sorted(problems))
