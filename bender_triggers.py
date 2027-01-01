"""Shared address rules for text, voice, photo captions and video notes."""
import re

EX_ADDRESS_RE = re.compile(r'(?i)^экс(?:перт)?(?=$|[\s,!.?:;])')
EX_VIDEO_PATTERN = r'(?i)^\s*экс(?:перт)?[\s,!.?:;]+кружок(?=\s|$)'
EX_VIDEO_RE = re.compile(EX_VIDEO_PATTERN)
COMMAND_RE = re.compile(r'(?i)^/bender(?:@[a-z0-9_]+)?(?=\s|$)')


def parse_video_request(text):
    """Return the query, including an empty query, or None for non-triggers."""
    text = (text or '').strip()
    match = COMMAND_RE.match(text) or EX_VIDEO_RE.match(text)
    return text[match.end():].strip() if match else None


def is_reply_to_bot(message):
    """Only a direct reply to this bot is an implicit address."""
    source = getattr(message, 'reply_to_message', None)
    author = getattr(source, 'from_user', None)
    bot = getattr(message, 'bot', None)
    author_id = getattr(author, 'id', None)
    bot_id = getattr(bot, 'id', None)
    return isinstance(author_id, int) and not isinstance(author_id, bool) and author_id > 0 and author_id == bot_id
