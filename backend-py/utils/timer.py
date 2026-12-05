#!/usr/bin/env python
"""Timer module"""

import asyncio
import contextlib
from collections.abc import Awaitable, Callable


class Timer:
    """Periodic async timer"""

    def __init__(self, interval: float, callback: Callable[[], Awaitable[None]]) -> None:
        self._interval = interval
        self._callback = callback
        self._task: asyncio.Task | None = None

    @property
    def running(self) -> bool:
        return self._task is not None and not self._task.done()

    async def _run(self) -> None:
        while True:
            await self._callback()
            await asyncio.sleep(self._interval)

    def start(self) -> None:
        """Start timer if not already running"""
        if not self.running:
            self._task = asyncio.create_task(self._run())

    async def cancel(self) -> None:
        """Stop timer"""
        if self._task and not self._task.done():
            self._task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self._task
        self._task = None
