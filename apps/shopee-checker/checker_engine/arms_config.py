"""
arms_config.py — Single Source of Truth configuration loader for all ARMS Python tools.
Loads root `arms-platform/.env` first (then local `apps/shopee-checker/.env` as fallback),
parses the exact MongoDB DB name from `MONGODB_URI` (e.g. `arms_v2`), and NEVER hardcodes `"arms"`.
"""
import os
from pathlib import Path
from typing import Tuple
from urllib.parse import urlparse
from dotenv import load_dotenv

CHECKER_DIR = Path(__file__).resolve().parent.parent
ARMS_ROOT_DIR = CHECKER_DIR.parent.parent
ROOT_ENV_PATH = ARMS_ROOT_DIR / ".env"
LOCAL_ENV_PATH = CHECKER_DIR / ".env"

# Load root .env FIRST so workspace root is always the authoritative config source
if ROOT_ENV_PATH.exists():
    load_dotenv(ROOT_ENV_PATH, override=False)
if LOCAL_ENV_PATH.exists():
    load_dotenv(LOCAL_ENV_PATH, override=False)


def parse_mongo_db_name(uri: str, default_db: str = "arms_v2") -> str:
    """Extract database name cleanly from a MongoDB URI (e.g. mongodb://localhost:27017/arms_v2?foo=bar -> arms_v2)."""
    if not uri:
        return default_db
    parsed = urlparse(uri)
    db_name = (parsed.path or "").lstrip("/").split("?")[0].strip()
    return db_name or default_db


def get_arms_mongo_config() -> Tuple[str, str]:
    """Return (mongo_uri, db_name) for ARMS Enterprise DWH."""
    uri = (
        os.getenv("MONGODB_URI")
        or os.getenv("MONGO_URI")
        or "mongodb://localhost:27017/arms_v2"
    ).strip()
    db_name = os.getenv("ARMS_DB_NAME") or parse_mongo_db_name(uri, default_db="arms_v2")
    return uri, db_name


def get_arms_api_config() -> Tuple[str, str]:
    """Return (api_url, api_key) for ARMS NestJS REST API."""
    port = os.getenv("PORT", "4000").strip() or "4000"
    api_url = (os.getenv("ARMS_API_URL") or f"http://localhost:{port}/api").rstrip("/")
    api_key = (os.getenv("ARMS_API_KEY") or "").strip()
    return api_url, api_key


def get_encryption_key_base64() -> str:
    """Return ENCRYPTION_KEY_BASE64 matching @arms/shared CryptoService."""
    return (os.getenv("ENCRYPTION_KEY_BASE64") or "").strip()


def get_redis_url() -> str:
    return (os.getenv("REDIS_URL") or "redis://localhost:6379").strip()
