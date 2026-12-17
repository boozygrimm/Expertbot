"""Ограниченные проверки живого процесса, без публичных технических деталей."""
from __future__ import annotations

import asyncio
import logging
import time
from typing import Any

logger = logging.getLogger(__name__)
INTERVAL = 60.0
TIMEOUT = 5.0
MAX_AGE = 150.0
CONFIRMATIONS = 2
LABELS = {'mongo': 'MongoDB', 'telegram': 'Telegram API', 'polling': 'задача polling'}


class HealthMonitor:
    def __init__(self, *, interval: float = INTERVAL, timeout: float = TIMEOUT,
                 max_age: float = MAX_AGE, confirmations: int = CONFIRMATIONS):
        self.interval = interval
        self.timeout = timeout
        self.max_age = max_age
        self.confirmations = confirmations
        self.polling_active = False
        self.last_check: float | None = None
        self.results: dict[str, bool | None] = dict.fromkeys(LABELS)
        self.stable: dict[str, bool | None] = dict.fromkeys(LABELS)
        self.streak: dict[str, int] = dict.fromkeys(LABELS, 0)
        self.candidate: dict[str, bool | None] = dict.fromkeys(LABELS)
        # Only send recovery for incidents that were actually delivered.
        self.alerted: dict[str, bool] = dict.fromkeys(LABELS, False)

    @property
    def fresh(self) -> bool:
        return self.last_check is not None and time.monotonic() - self.last_check <= self.max_age

    @property
    def ready(self) -> bool:
        return self.fresh and self.polling_active and all(value is True for value in self.results.values())

    async def _probe(self, call: Any) -> bool:
        try:
            await asyncio.wait_for(call(), timeout=self.timeout)
            return True
        except Exception as exc:
            logger.warning('Проверка доступности не удалась: %s', type(exc).__name__)
            return False

    async def check_once(self, database: Any, bot: Any, owner_id: int) -> None:
        mongo_ok, telegram_ok = await asyncio.gather(
            self._probe(lambda: database.client.admin.command('ping')),
            self._probe(bot.get_me),
        )
        values = {'mongo': mongo_ok, 'telegram': telegram_ok, 'polling': self.polling_active}
        self.results.update(values)
        self.last_check = time.monotonic()
        for key, current in values.items():
            if current == self.stable[key]:
                self.streak[key] = 0
                self.candidate[key] = None
            else:
                if self.candidate[key] != current:
                    self.candidate[key] = current
                    self.streak[key] = 0
                self.streak[key] += 1
                if self.streak[key] >= self.confirmations:
                    self.stable[key] = current
                    self.streak[key] = 0
                    self.candidate[key] = None

        failures = [key for key in LABELS if self.stable[key] is False and not self.alerted[key]]
        recovered = [key for key in LABELS if self.stable[key] is True and self.alerted[key]]
        if not failures and not recovered:
            return
        lines = ['📡 Состояние ExpertBot']
        if failures:
            lines.append('⚠️ Нет связи / не работает: ' + ', '.join(LABELS[k] for k in failures))
        if recovered:
            lines.append('✅ Восстановлено: ' + ', '.join(LABELS[k] for k in recovered))
        lines.append('Проверки выполняются из работающего процесса; полное отключение требует внешнего мониторинга.')
        try:
            await asyncio.wait_for(bot.send_message(owner_id, '\n'.join(lines)), timeout=self.timeout)
        except Exception as exc:
            # Retry next cycle; do not expose error content or mark undelivered alerts.
            logger.warning('Не удалось отправить статус владельцу: %s', type(exc).__name__)
            return
        for key in failures:
            self.alerted[key] = True
        for key in recovered:
            self.alerted[key] = False

    async def run(self, database: Any, bot: Any, owner_id: int) -> None:
        while True:
            try:
                await self.check_once(database, bot, owner_id)
            except Exception:
                logger.exception('Ошибка проверки доступности')
            await asyncio.sleep(self.interval)

    def owner_text(self) -> str:
        labels = {True: '✅ доступно', False: '⚠️ недоступно', None: '⏳ ещё не проверено'}
        lines = ['📡 Состояние сервиса']
        if not self.fresh and self.last_check is not None:
            lines.append('⚠️ Проверки устарели; монитор мог остановиться.')
        for key, label in LABELS.items():
            lines.append(f'· {label}: {labels[self.results[key]]}')
        lines.append('Polling: проверяется работа задачи, не доставка каждого сообщения.\n'
                     'Полное отключение бота или Telegram требует внешнего мониторинга.')
        return '\n'.join(lines)


monitor = HealthMonitor()
