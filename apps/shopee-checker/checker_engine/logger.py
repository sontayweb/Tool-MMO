import sys
from pathlib import Path
from loguru import logger
from checker_engine.config import LOGS_DIR, BASE_DIR

LOGS_DIR.mkdir(parents=True, exist_ok=True)
ROOT_LOGS_DIR = BASE_DIR.parent.parent / "logs"
ROOT_LOGS_DIR.mkdir(parents=True, exist_ok=True)

logger.remove()

# Terminal output with formatting (safe when running detached without stdout)
if sys.stdout is not None:
    try:
        logger.add(
            sys.stdout,
            colorize=True,
            format="<green>{time:YYYY-MM-DD HH:mm:ss}</green> | <level>{level: <8}</level> | <cyan>{name}</cyan>:<cyan>{function}</cyan>:<cyan>{line}</cyan> - <level>{message}</level>",
            level="INFO"
        )
    except Exception:
        pass

# File rotation logging inside apps/shopee-checker/logs
logger.add(
    LOGS_DIR / "checker_{time:YYYY-MM-DD}.log",
    rotation="00:00",
    retention="7 days",
    compression="zip",
    level="DEBUG",
    encoding="utf-8"
)

# Unified monorepo log at logs/checker.log for PM2 / background daemon monitoring
logger.add(
    ROOT_LOGS_DIR / "checker.log",
    rotation="20 MB",
    retention="7 days",
    level="INFO",
    encoding="utf-8"
)

def get_logger():
    return logger
