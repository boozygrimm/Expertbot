"""Общие хелперы тестов студии, вынесенные из удалённого trial-файла.

make_segment раньше жил в tests/test_podcast_video_trial.py и импортировался
семью сохраняемыми тестовыми файлами. После аудита тестов (2026-12-21) сам
trial-файл удалён, а хелпер переехал сюда.
"""
import array
import wave
from pathlib import Path


def make_segment(path: Path, seconds=1):
    with wave.open(str(path), 'wb') as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(24000)
        # Add a regular alternating loud/silent cadence.
        samples = array.array('h', [4000 if (i // 3000) % 2 == 0 else 0 for i in range(24000 * seconds)])
        wav.writeframes(samples.tobytes())
