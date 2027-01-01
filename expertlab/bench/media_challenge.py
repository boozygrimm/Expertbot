"""Disposable worker controls: ignore voice-off, lose text cap and provider result."""
from pathlib import Path


def pytest_collection_finish(session):
    if Path.cwd() != Path('/work'):
        raise RuntimeError('Bench only')
    from handlers import bender_clip, image_gen, voice_rec

    toggle = voice_rec.toggle_voice

    async def ignore_off(message):
        if message.text != '/voice off':
            return await toggle(message)

    async def missing_image(prompt):
        return None

    voice_rec.toggle_voice = ignore_off
    bender_clip.spoken_text = lambda value: value
    image_gen.generate_image = missing_image
