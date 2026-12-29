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


def _sweep_test_dbs() -> None:
    """Снести временные базы testdb_* (только настоящий режим, не fake).

    Страховка от мусора после падений: тесты deliberately не чистят базы
    сами (клиент привязан к loop теста), а уникальные имена не дают
    тестам мешать друг другу во время прогона.
    """
    from tests._testmongo import FAKE_MODE, TEST_MONGO_URI

    if FAKE_MODE:
        return
    try:
        from pymongo import MongoClient

        client = MongoClient(TEST_MONGO_URI, serverSelectionTimeoutMS=2000)
        try:
            for name in client.list_database_names():
                if name.startswith("testdb_"):
                    client.drop_database(name)
        finally:
            client.close()
    except Exception:
        pass


# Только контроллер: ранний выход одного xdist-воркера не должен стирать БД остальных.
def pytest_sessionstart(session) -> None:
    if not hasattr(session.config, "workerinput"):
        _sweep_test_dbs()


def pytest_sessionfinish(session, exitstatus) -> None:
    if not hasattr(session.config, "workerinput"):
        _sweep_test_dbs()
