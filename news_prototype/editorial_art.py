"""Optional FLUX illustrations, serialized by the trial launcher lock."""
import base64
from datetime import datetime, timezone
from hashlib import sha256
from io import BytesIO
import os
from pathlib import Path
import tempfile

from PIL import Image, ImageDraw
from handlers import image_providers
from news_prototype.editorial_env import accounts, read
from news_prototype.news_image_codec import make_thumbnail

AVATAR = Path(__file__).with_name('alkokula.jpg')
STYLE = ('One witty editorial cartoon, dramatic composition, expressive faces, glossy retro comic ink, '
         'deep blue shadows and warm rim light. Simple poses, no lettering, no logos, no panels. ')


def cameo(jpeg):
    with Image.open(BytesIO(base64.b64decode(jpeg))) as canvas, Image.open(AVATAR) as avatar:
        size = canvas.width // 12
        mask = Image.new('L', (size, size))
        ImageDraw.Draw(mask).ellipse((0, 0, size-1, size-1), fill=255)
        canvas.paste(avatar.resize(mask.size), (canvas.width-size-12, canvas.height-size-12), mask)
        buf = BytesIO()
        canvas.save(buf, 'JPEG', quality=92)
        return make_thumbnail(buf.getvalue())


class Artist:
    def __init__(self, root):
        self.enabled = os.getenv('NEWS_ART_ROOT') == str(root.resolve())
        self.folder = root.parent / 'illustrations' / 'events'
        self.reason = 'not_configured'
        self.calls = 0
        self.root = root.parent
        release = Path(__file__).resolve().parents[1]
        self.private = release.parent / 'artist-private' if release.name.startswith('artist.') or (release / '.dedicated-art').exists() else None

    def budget(self):
        if self.private is None:
            return 9
        value = int((self.private / 'limit').read_text())
        if not 0 <= value <= 48:
            raise ValueError('Invalid artist budget')
        return value

    def select_account(self, day):
        pool = accounts(read(self.private or self.root))
        if self.private and len(pool) != 1:
            raise ValueError('Dedicated artist requires one account')
        cursor = self.folder / 'cursor'
        start = int(cursor.read_text()) if cursor.exists() else 0
        for i in range(len(pool)):
            index = (start + i) % len(pool)
            pair = pool[index]
            key = sha256(pair[0].lower().encode()).hexdigest()
            pause = self.folder / (day.name + '-' + key + '.pause')
            if not pause.exists():
                cursor.write_text(str(index + 1))
                return pair, pause
        return None, None

    async def draw(self, post):
        if not self.enabled:
            return ''
        self.reason = 'cached'
        digest = sha256(post['event'].encode()).hexdigest()
        target = self.folder / (digest + '.jpg')
        if target.exists():
            return base64.b64encode(target.read_bytes()).decode('ascii')
        scene = post.get('scene')
        if not isinstance(scene, str) or not 12 <= len(scene.strip()) <= 600 or '://' in scene:
            self.reason = 'invalid_scene' if scene else 'missing_scene'
            return ''
        # Charge before I/O, including timeouts. Shared installations retain their original cap.
        day = self.folder / datetime.now(timezone.utc).date().isoformat()
        day.mkdir(mode=0o700, parents=True, exist_ok=True)
        attempt = day / digest
        if attempt.exists():
            self.reason = 'already_attempted'
            return ''
        if len(list(day.iterdir())) >= self.budget():
            self.reason = 'daily_limit'
            return ''
        role = int(digest[:8], 16) % 10
        reference = AVATAR.read_bytes() if role < 3 else None
        prompt = STYLE + scene
        if reference:
            prompt += (' Include the same smirking blue shark reporter from input image 0 reacting to this scene. '
                       'Adapt his outfit to the setting. Keep the main action visible.')
        credentials, pause = self.select_account(day)
        if not credentials:
            self.reason = 'no_available_account'
            return ''
        attempt.touch(exist_ok=False)
        self.reason = 'generated'
        self.calls += 1
        try:
            raw = await image_providers.fetch_cloudflare(prompt, reference=reference, credentials=credentials)
        except image_providers.ImageProviderError as exc:
            if str(exc).startswith(('HTTP 429 category=http_availability ', 'HTTP 401 category=http_availability ')):
                self.reason = 'http_'+str(exc).split()[1]
                pause.touch()
                print('Cloudflare: пауза аккаунта до следующих суток UTC, без повтора рисунка.')
                return ''
            raise
        jpeg = make_thumbnail(raw)
        if role == 3:
            jpeg = cameo(jpeg)
        with tempfile.TemporaryDirectory(dir=self.folder) as tmp:
            path = Path(tmp) / target.name
            path.write_bytes(base64.b64decode(jpeg))
            path.replace(target)
        return jpeg
