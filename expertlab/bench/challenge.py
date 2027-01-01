"""Fixed negative controls in disposable pytest workers only."""
from pathlib import Path


def pytest_collection_finish(session):
    if Path.cwd() != Path('/work'):
        raise RuntimeError('Bench only')
    import ai_music_query
    from handlers import music
    from news_prototype import editorial_meeting

    duration = music.format_duration
    music.format_duration = lambda seconds: duration(seconds).replace(':', ':0')
    ai_music_query.cleanup_music_query = lambda user_query: user_query.strip()
    editorial_meeting.relevant = lambda cards, memory: []
