from __future__ import annotations

import logging
import signal
import time

from app.core.logging import configure_logging
from app.services.worker import process_pending_queue_once

configure_logging("INFO")
logger = logging.getLogger(__name__)
_running = True


def _handle_stop(signum, _frame):
    global _running
    logger.info("Worker received stop signal", extra={"extra_data": {"signal": signum}})
    _running = False


signal.signal(signal.SIGTERM, _handle_stop)
signal.signal(signal.SIGINT, _handle_stop)


def main() -> None:
    logger.info("DocSeal AI background worker started")
    while _running:
        try:
            processed = process_pending_queue_once()
            if not processed:
                time.sleep(0.25)
        except Exception as exc:
            logger.exception("Worker loop error", extra={"extra_data": {"error": str(exc)}})
            time.sleep(1.0)
    logger.info("DocSeal AI background worker exited cleanly")


if __name__ == "__main__":
    main()
