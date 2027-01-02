"""Isolated CPU trial on synthetic Russian episodes. No access to the real notebook."""
import hashlib
from pathlib import Path
import resource
import sys
import tempfile
from time import perf_counter

import attic


CASES = [
    ('Чем согреть комнату?', 'Сломался радиатор отопления.'),
    ('Почему поезд опоздал?', 'Из-за метели задержали электричку.'),
    ('Как вернуть стёртые снимки?', 'Фотографии восстановили из резервной копии.'),
    ('Откуда вода на полу?', 'Протекает труба под раковиной.'),
    ('Кто лечит животных?', 'Ветеринар осмотрел щенка.'),
    ('Где оставить автомобиль?', 'У вокзала открыли подземную парковку.'),
    ('Чем расплатиться без наличных?', 'Магазин принимает банковские карты.'),
    ('Как переправиться на другой берег?', 'Паром отходит от причала каждые полчаса.'),
    ('Как восстановили фотографии?', 'Фотографии восстановили из резервной копии.'),
    ('Как часто отходит паром?', 'Паром отходит от причала каждые полчаса.'),
]
DISTRACTORS = ['Вода в реке холодная.', 'Пассажир опоздал на поезд.',
               'Автомобиль оставил след на снегу.', 'Комнату перекрасили в зелёный цвет.']
FILES = {'model_quantized.onnx':'f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193',
         'tokenizer.json':'0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39'}


def encoder(folder):
    import numpy as np
    import onnxruntime as ort
    import tokenizers
    for name, digest in FILES.items():
        with (folder/name).open('rb') as stream:
            if hashlib.file_digest(stream,'sha256').hexdigest() != digest:
                raise ValueError(name)
    start = perf_counter()
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 2
    model = ort.InferenceSession(str(folder/'model_quantized.onnx'), opts, providers=['CPUExecutionProvider'])
    tokenizer = tokenizers.Tokenizer.from_file(str(folder/'tokenizer.json'))
    if tokenizer.padding is not None:
        raise ValueError("Expected unpadded tokenizer")
    print(ort.__version__,tokenizers.__version__,np.__version__,'load_ms',round(1000*(perf_counter()-start)))

    def embed(text):
        ids = np.array([tokenizer.encode(text).ids],dtype=np.int64)
        inputs = {'input_ids':ids, 'attention_mask':np.ones_like(ids), 'token_type_ids':np.zeros_like(ids)}
        hidden = model.run(None,{x.name:inputs[x.name] for x in model.get_inputs()})[0]
        vector = hidden[0].mean(axis=0)
        return vector / np.linalg.norm(vector)

    return embed


def main(folder):
    import numpy as np
    embed = encoder(folder)
    texts = list(dict.fromkeys(text for _,text in CASES)) + DISTRACTORS
    vectors = np.stack([embed('passage: '+t) for t in texts])
    scores = []
    times = []
    with tempfile.TemporaryDirectory() as tmp:
        db = attic.connect(Path(tmp))
        for text in texts:
            attic.put(db,dict(source='fixture',episode=text))
        for query, expected in CASES:
            lexical = [r['episode'] for r in attic.recall(db,query)]
            start = perf_counter()
            order = np.argsort(-(vectors @ embed('query: '+query)))
            times.append(1000*(perf_counter()-start))
            result = [texts[i] for i in order]
            scores.append([expected in rank[:k] for rank in (lexical,result) for k in (1,3)])
            print(query,'FTS:',lexical[:1],'E5:',result[0])
        db.close()
    print('FTS@1 @3 E5@1 @3',np.sum(scores,axis=0),'of',len(scores))
    print('median_ms',round(float(np.median(times)),2),'peak_MiB',resource.getrusage(resource.RUSAGE_SELF).ru_maxrss//1024)


if __name__ == '__main__':
    main(Path(sys.argv[1]))
