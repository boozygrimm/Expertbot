"""Общая конфигурация pytest: автоматическая разметка медленных видео-тестов."""
from __future__ import annotations

import os
from pathlib import Path
import pytest

# Владелец для тестов: config.ADMIN_ID обязателен и personal id в репозитории нет.
os.environ.setdefault('ADMIN_ID', '12345')

from tests._suite_split import classify_test_file, ROOT


def pytest_collection_modifyitems(config: pytest.Config, items: list[pytest.Item]) -> None:
    cache: dict[Path, bool] = {}
    marker = pytest.mark.video_slow
    for item in items:
        path = Path(str(item.path)).resolve()
        is_slow = cache.get(path)
        if is_slow is None:
            try:
                is_slow = classify_test_file(path, ROOT) == "studio_video"
            except OSError:
                is_slow = False
            cache[path] = is_slow
        if is_slow:
            item.add_marker(marker)
