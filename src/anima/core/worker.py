"""Background worker for automatic extraction and scheduled nightly dreaming.

Hosts that stay alive (``anima serve``, Docker, embedded AstrBot) start one
``DreamWorker`` per ``Anima`` instance and stop it on shutdown. The core
itself never spawns threads implicitly on ``Anima.open()``.
"""

from __future__ import annotations

import logging
import threading
from datetime import datetime

from anima.core.instance import Anima

log = logging.getLogger("anima.worker")


class DreamWorker:
    def __init__(self, jr: Anima, *, poll_seconds: float = 15.0) -> None:
        self.jr = jr
        self.poll_seconds = poll_seconds
        self._wake = threading.Event()
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._last_nightly_date: str | None = None

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        # This instance exclusively owns its data directory. Resume after an interrupted shutdown.
        with self.jr.db.tx() as c:
            c.execute("UPDATE jobs SET state='queued' WHERE kind='extract' AND state='running'")
        self._stop.clear()
        self._thread = threading.Thread(target=self._loop, name="anima-dream-worker", daemon=True)
        self._thread.start()

    def wake(self) -> None:
        self._wake.set()

    def stop(self, timeout: float | None = None) -> None:
        """Finish the active chunk before the host relinquishes its database lock."""
        self._stop.set()
        self._wake.set()
        if self._thread and self._thread.is_alive():
            self._thread.join(timeout=timeout)
            if self._thread.is_alive():
                raise TimeoutError("自动整理尚未停止，请等待当前请求完成")
        self._thread = None

    def _loop(self) -> None:
        while not self._stop.is_set():
            try:
                self._tick()
            except Exception as exc:  # pragma: no cover - defensive guard so worker stays alive
                log.warning("Background processing stopped for this pass (%s)", type(exc).__name__)
            self._wake.wait(timeout=self.poll_seconds)
            self._wake.clear()

    def _tick(self) -> None:
        if self._stop.is_set():
            return
        policy = self.jr.gateway.get_policy()
        if not self.jr.gateway.background_allowed():
            return
        if policy.get("auto_extract"):
            self.jr.writer.tick()
        if not self._stop.is_set():
            self.jr.moods.tick(self._stop)
        if not self._stop.is_set():
            self.jr.world.tick(self._stop)
        if not self._stop.is_set():
            self.jr.life.tick(self._stop)
        if not self._stop.is_set():
            self.jr.circle.tick(self._stop)
        if not self._stop.is_set():
            self.jr.vectors.tick(self._stop)
        if self._stop.is_set() or not self.jr.gateway.is_configured("extraction"):
            return

        # 1. Drain queued extraction jobs if auto_extract is enabled.
        if policy.get("auto_extract"):
            while not self._stop.is_set():
                res = self.jr.dreaming.process_queued_jobs(max_jobs=3, cancel=self._stop)
                if not res or not res.get("stats", {}).get("events_read"):
                    break

        # 2. Nightly scheduled consolidation (once per local calendar day at schedule_hour).
        if not self._stop.is_set() and policy.get("nightly_enabled"):
            now = datetime.now()
            today = now.strftime("%Y-%m-%d")
            if now.hour == int(policy.get("schedule_hour", 3)) and self._last_nightly_date != today:
                self._last_nightly_date = today
                if self.jr.dreaming.pending_event_stats()["unread_events"] > 0:
                    self.jr.dreaming.run_dream(kind="dream", background=True, cancel=self._stop)
