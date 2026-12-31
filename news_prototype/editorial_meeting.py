"""Reader-first grouping of reviewed dossiers, before writing. No authority to publish."""

PROMPT = '''Планёрка. Какие материалы читателю интереснее получить одной историей?
Рассмотри разные названия и языки. При совпадении события выбери главным самый содержательный актуальный повод,
остальные сообщения о нём объедини. Старый анонс, справку или страницу продукта присоедини как фон к новой новости.
Обнаружение старого документа не делает событие свежим. Не объединяй разные новости только по общей теме,
герою, игре или продукту. Разные релизы, тесты и происшествия самостоятельны, если важны сами по себе.
Если уже есть публикация или материал в очереди, пропусти только несомненный пересказ без изменений.
Перед ответом проверь каждую оставшуюся карточку: есть ли у неё самостоятельный свежий повод?
Если в подборке есть следующий этап события, прежнее приглашение к нему и карточка продукта без новой
информации не заслуживают отдельных публикаций. Включи ОБА вида контекста в background главного материала,
даже если их нашли сегодня. Сопоставляй по смыслу выдержки, а не по одной дате загрузки или заголовку.
Существенное развитие оставь, отметь связь с предыдущим заголовком. При сомнениях ничего не меняй.
Формат: {"stories":[{"lead":2,"same":[1],"background":[3]}],"repeat":[[4,1]],"update":[[2,2]]}.
Номера целые с 1. В парах сначала номер кандидата, затем номер из memory. Каждый кандидат входит максимум
в одну историю. В update допустим главный или отдельный материал. Без решений верни {}.'''


def dossier(group, documents, extras):
    refs = [r['revision'] for r in group['reports']]
    return next((extras[r] for r in refs if r in extras),
                {r:documents[r] for r in refs if r in documents})


def plan(groups, bundles, memory, answer, validate):
    if not isinstance(answer, dict) or answer.keys() - {'stories','repeat','update'}:
        raise ValueError('unexpected response')
    def index(value, pool):
        if type(value) is not int or not 1 <= value <= len(pool):
            raise ValueError('invalid reference')
        return value-1

    used, omitted, edits, extra = set(), {}, {}, {}
    for story in answer.get('stories', []):
        if not isinstance(story,dict) or story.keys() - {'lead','same','background'}:
            raise ValueError('invalid story')
        same, back = story.get('same',[]), story.get('background',[])
        ids = [index(n,groups) for n in [story['lead']] + same + back]
        lead = ids[0]
        if len(ids)<2 or len(set(ids)) != len(ids) or used.intersection(ids):
            raise ValueError('overlapping stories')
        used.update(ids)
        reports = [r for i in ids for r in groups[i]['reports']]
        docs = {ref:doc for i in ids for ref,doc in bundles[i].items()}
        current = {ref for i in ids[:1+len(same)] for ref in bundles[i]}
        background = sorted(docs.keys()-current)
        merged = dict(groups[lead],reports=reports,background=background,
                      lead_refs=[r['revision'] for r in groups[lead]['reports']])
        if validate(merged,docs):
            raise ValueError('invalid union')
        edits[lead] = merged
        extra[reports[0]['revision']] = docs
        for i in ids[1:]:
            omitted[i] = 'merged_story'
    for action in ('repeat','update'):
        for candidate, prior in answer.get(action,[]):
            i = index(candidate,groups)
            item = memory[index(prior,memory)]
            if i in omitted or 'followup' in edits.get(i,{}) or (action=='repeat' and i in used):
                raise ValueError('conflicting decision')
            if action=='repeat':
                omitted[i] = 'already_covered'
            else:
                edits[i] = dict(edits.get(i,groups[i]),followup=item)
    return edits,extra,omitted


def meeting(db, groups, documents, extras, memory, model, rules, validate):
    eligible, bundles, cards = [], [], []
    for group in groups:
        docs = dossier(group,documents,extras)
        if validate(group,docs):
            continue
        lead = group['reports'][0]
        title = db.execute('SELECT title FROM publications WHERE revision=?',(lead['revision'],)).fetchone()[0]
        cards.append(dict(id=len(cards)+1, title=title[:240], summary=lead.get('summary','')[:320],
                          reason=lead.get('reason','')[:150], topic=group['topic'],
                          sources=[dict(url=d.get('origin','')[:200],date=d.get('original_date') or
                                        (None if d.get('discovered') else d['published_at']),
                                        excerpt=d['text'][:180]) for d in list(docs.values())[:4]]))
        eligible.append(group)
        bundles.append(docs)
    if not cards or (len(cards)==1 and not memory):
        return groups,extras,{}
    answer = model('meeting',rules+PROMPT,dict(candidates=cards,memory=memory))
    edits,extra,omitted = plan(eligible,bundles,memory,answer,validate)
    changed = {eligible[i]['event_id']:g for i,g in edits.items()}
    skipped = {eligible[i]['event_id']:[why] for i,why in omitted.items()}
    return ([changed.get(g['event_id'],g) for g in groups if g['event_id'] not in skipped],
            extras | extra, skipped)
