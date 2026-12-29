"""Three fixed FLUX reference trials. No publishing, model fallback or automatic retries."""
import asyncio
import getpass
from io import BytesIO
import os
from pathlib import Path
import sys
import tempfile
import warnings

from PIL import Image
from handlers import image_providers as provider

STYLE = ('Create one landscape-composed editorial cartoon within a square canvas. Use input image 0 '
         'for the same mischievous blue shark editor, half-lidded eyes, toothy grin, dark waistcoat, '
         'white shirt, red tie and golden pen-nib pendant. Match the glossy retro sci-fi cartoon style, '
         'deep blues and warm rim light. New scene, edge to edge, no circular frame, no lettering or logos. ')
SCENES = {
    '01-agentguard': 'The shark is the star, heels dug into the floor of a server room, gripping a taut leash '
                     'attached to a tiny gleeful robot lunging at a huge red button. A horrified technician hugs a server rack.',
    '02-nixbox': 'Close-up of a smartphone on a cluttered desk. A large determined penguin squeezes out of '
                 'the screen carrying a keyboard and monitor. The shark is a tiny Easter egg reflected in the glass, '
                 'not the main subject. Cool dawn sunlight.',
    '03-passportchecker': 'At a futuristic airport the shark nervously hands his passport to a deadpan '
                          'robot border officer. An enormous magnifying glass enlarges the tiny shark portrait '
                          'on the passport. A long queue of impatient aliens behind them. Side view, golden evening light.',
}


async def generate(folder, reference):
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    for name, scene in SCENES.items():
        target = folder / (name + '.jpg')
        if target.exists():
            print('Уже готово:', target)
            continue
        print('FLUX.2 Klein 4B →', name, flush=True)
        raw = await provider.fetch_cloudflare(STYLE + scene, reference=reference)
        with Image.open(BytesIO(raw)) as image, tempfile.TemporaryDirectory(dir=folder) as tmp:
            path = Path(tmp) / target.name
            image.convert('RGB').save(path, quality=94, format='JPEG')
            path.replace(target)
        print('Сохранено:', target, flush=True)


def main():
    folder = Path(sys.argv[1])
    if all((folder / (name + '.jpg')).exists() for name in SCENES):
        print('Все три файла уже готовы:', folder)
        return
    print('До трёх запросов Cloudflare, общая квота с ботом. Только для Workers Free без платного перерасхода.')
    from news_prototype.editorial_env import accounts, read, CF
    pool = accounts(read(folder.parent.parent))
    if pool:
        os.environ.update(dict(zip(CF, pool[0])))
    with warnings.catch_warnings():
        warnings.simplefilter('error', getpass.GetPassWarning)
        for key in ('CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_AI_TOKEN'):
            if not os.environ.get(key, '').strip():
                os.environ[key] = getpass.getpass(key + ' (скрыто, только для этого запуска): ').strip()
    asyncio.run(generate(folder, Path(__file__).with_name('alkokula.jpg').read_bytes()))


if __name__ == '__main__':
    try:
        main()
    except provider.ImageProviderError as exc:
        sys.exit(f'Cloudflare: {exc}. Остановлено без повторов.')
    except (Exception, KeyboardInterrupt) as exc:
        sys.exit(f'Проба остановлена: {type(exc).__name__}')
