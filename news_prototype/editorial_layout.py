"""Shared reading layout for HTML and Telegram; all article content is plain text."""
import base64
from html import escape
from io import BytesIO
import re


NAME = re.compile(r'«[^«»\n.!?]{2,42}»|\b[A-Z][a-zA-Z0-9]{2,}(?: [A-Z0-9][a-zA-Z0-9]*){0,2}\b')


def plain_dashes(text):
    return text.replace('—', '-').replace('–', '-')


def paragraphs(lines):
    for line in lines:
        while len(line) > 340:
            ends = [m.end() for m in re.finditer(r'[.!?…]»?(?=\s+[А-ЯЁA-Z«])', line)
                    if m.end() >= 85 and len(line) - m.end() >= 55
                    and not re.search(r'\b[А-ЯЁA-Z]\.$', line[:m.end()])]
            if not ends:
                break
            end = min(ends, key=lambda n: abs(n - 230))
            yield line[:end]
            line = line[end:].lstrip()
        if line:
            yield line


def styled(lines):
    seen = set()
    aside = False
    for text in paragraphs(lines):
        if not aside and len(text) <= 200 and re.match(r'(?:От редакции:|Редакция\b|Мы в редакции\b)', text):
            aside = True
            yield [dict(type='italic', text=text)]
            continue
        spans = []
        for match in NAME.finditer(text):
            name = match.group()
            if len(seen) >= 2 or name.casefold() in seen or name.startswith('«') and not name[1].isupper():
                continue
            seen.add(name.casefold())
            if match.start():
                spans.append(text[:match.start()])
            spans.append(dict(type='bold', text=name))
            text = text[match.end():]
            break
        if text:
            spans.append(text)
        yield spans


def html_body(lines):
    def span(part):
        if isinstance(part, str):
            return escape(part)
        tag = 'strong' if part['type'] == 'bold' else 'em'
        return f'<{tag}>{escape(part["text"])}</{tag}>'
    return ''.join('<p>' + ''.join(map(span, parts)) + '</p>' for parts in styled(lines))


def fit_photo(encoded):
    # Telegram scales media to the column width. Add side margins, never crop credits.
    from PIL import Image
    from news_prototype.news_image_codec import make_thumbnail
    raw = base64.b64decode(encoded, validate=True)
    with Image.open(BytesIO(raw), formats=['JPEG']) as image:
        if max(image.size) > 800 or image.height <= image.width:
            return encoded
        canvas = Image.new('RGB', (image.height, image.height), '#162638')
        canvas.paste(image, ((image.height - image.width) // 2, 0))
        with BytesIO() as out:
            canvas.save(out, format='PNG')
            return make_thumbnail(out.getvalue())
