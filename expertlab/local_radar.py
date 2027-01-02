"""Local retrieval controls: four common documents, then two technical decoys."""
from pathlib import Path
import resource
import sys
import tempfile
from time import perf_counter

import attic
import radar_trial
from semantic_trial import encoder

QUESTIONS = [
    ('Как превратить рисунки в подвижную трёхмерную модель персонажа?', 1),
    ('Как автоматически находить и регулярно перепроверять доступные программные интерфейсы?', 3),
    ('Как по речи получить текст без подключения к интернету?', None),
    ('Как рассчитать остаток бесплатной квоты на генерацию изображений через API?', None),
]
DECOYS = ['Художник рисует портрет персонажа. Программа раскрашивает рисунки в браузере, но не строит объём.',
          'Программные интерфейсы для приложения описаны в документации. Разработчики вручную публикуют список вызовов API.']


def run(folder):
    import numpy as np
    embed = encoder(folder)
    docs = [row[2] for row in radar_trial.CASES] + DECOYS
    vectors = np.stack([embed('passage: '+t) for t in docs])
    queries = []
    start = perf_counter()
    for q, _ in QUESTIONS:
        queries.append(embed('query: '+q))
    print('mean_query_ms', round((perf_counter()-start)*1000/len(queries),2))
    for n in (4,6):
        with tempfile.TemporaryDirectory() as tmp:
            db = attic.connect(Path(tmp))
            try:
                for t in docs[:n]:
                    attic.put(db,dict(source='fixture',episode=t))
                for i, (q, target) in enumerate(QUESTIONS):
                    lexical = [docs.index(r['episode'])+1 for r in attic.recall(db,q)]
                    scores = vectors[:n] @ queries[i]
                    ranking = [int(k)+1 for k in np.argsort(-scores)]
                    def rrf(k):
                        return sum(1/(61+order.index(k)) for order in (ranking,lexical) if k in order)
                    hybrid = sorted(ranking,key=rrf,reverse=True)
                    print(n,i+1,'expected',target,'FTS',lexical[:1],'E5',ranking[0],
                          'RRF',hybrid[0],'cosine',[round(float(x),4) for x in scores])
            finally:
                db.close()
    print('peak_MiB',resource.getrusage(resource.RUSAGE_SELF).ru_maxrss//1024)


if __name__ == '__main__':
    run(Path(sys.argv[1]))
