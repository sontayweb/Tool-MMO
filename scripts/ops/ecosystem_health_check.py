"""
ecosystem_health_check.py — ARMS Enterprise V2.5 Unified Ecosystem Pre-Flight Diagnostic (100% Read-Only).

Checks every component of the ARMS Enterprise ecosystem & reference bridges in < 3 seconds:
  1. Root directory hygiene (Rule 14: exact 8 core config files).
  2. `.env` Single Source of Truth alignment across root, `apps/api/.env`, and `apps/worker/.env`.
  3. MongoDB connectivity (`arms_v2` active + `arms` rollback intact + 0 integrity leaks).
  4. Redis connectivity (BullMQ queue readiness).
  5. Google Drive OAuth2 credentials (`config/credentials/`).
  6. Shopee Checker Header Pool, Proxy Pool, and Python AES-GCM decryption compatibility.
  7. Local 136 `.txt` data lake (`data/collected_accounts_txt/`).
  8. Sibling `mmo-automation-suite` reference ecosystem bridge detection (Outlook / TikTok / Shopee).
"""
import argparse
import json
import os
import socket
import sys
from pathlib import Path
from typing import Any, Dict

import pymongo

ROOT_DIR = Path(__file__).resolve().parents[2]
CHECKER_DIR = ROOT_DIR / "apps" / "shopee-checker"
if str(CHECKER_DIR) not in sys.path:
    sys.path.insert(0, str(CHECKER_DIR))

from checker_engine.arms_config import get_arms_api_config, get_arms_mongo_config, get_redis_url
from checker_engine.crypto_utils import get_default_crypto
from checker_engine.header_pool import HeaderPoolManager
from checker_engine.proxy_manager import ProxyManager

EXPECTED_ROOT_FILES = {
    ".env", ".gitignore", "AGENTS.md", "README.md",
    "ecosystem.config.js", "package.json", "package-lock.json", "tsconfig.json",
}


def check_tcp(host: str, port: int, timeout: float = 1.5) -> bool:
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except Exception:
        return False


def read_env_mongo_uri(env_path: Path) -> str:
    if not env_path.exists():
        return ""
    for line in env_path.read_text(encoding="utf-8", errors="ignore").splitlines():
        t = line.strip()
        if t.startswith("MONGODB_URI="):
            return t.split("=", 1)[1].strip().strip("'\"")
    return ""


def run_health_check(quick: bool = False) -> Dict[str, Any]:
    uri, db_name = get_arms_mongo_config()
    api_url, api_key = get_arms_api_config()
    redis_url = get_redis_url()

    # 1. Root hygiene (Rule 14)
    root_files = {p.name for p in ROOT_DIR.iterdir() if p.is_file()}
    root_ok = root_files == EXPECTED_ROOT_FILES

    # 2. .env alignment
    root_uri = read_env_mongo_uri(ROOT_DIR / ".env")
    api_uri = read_env_mongo_uri(ROOT_DIR / "apps" / "api" / ".env")
    worker_uri = read_env_mongo_uri(ROOT_DIR / "apps" / "worker" / ".env")
    env_aligned = (root_uri == api_uri == worker_uri) and bool(root_uri)

    # 3. MongoDB check
    mongo_info: Dict[str, Any] = {"ok": False, "active_db": db_name}
    try:
        client = pymongo.MongoClient(uri, serverSelectionTimeoutMS=3000)
        client.admin.command("ping")
        db = client[db_name]
        acc_count = db.accounts.count_documents({})
        live_count = db.accounts.count_documents({"health_status": "LIVE"})
        oauth_count = db.accounts.count_documents({"custom_metadata.mail_oauth2.refresh_token": {"$exists": True, "$ne": ""}})
        avail_dead = db.accounts.count_documents({"status": "AVAILABLE", "health_status": {"$in": ["DEAD", "IVS_PENDING"]}})
        rollback_arms = client["arms"].accounts.count_documents({}) if "arms" in client.list_database_names() else 0

        # AES-GCM cross-compat smoke check (never prints secret)
        crypto_ok = False
        crypto = get_default_crypto()
        if crypto:
            sample = db.accounts.find_one({"password_enc": {"$exists": True, "$ne": None}})
            if sample:
                crypto_ok = len(crypto.safe_decrypt(sample.get("password_enc"))) > 0

        mongo_info = {
            "ok": True,
            "active_db": db_name,
            "accounts": acc_count,
            "shopee_live": live_count,
            "mail_oauth2_tokens": oauth_count,
            "available_dead_mismatch": avail_dead,
            "rollback_arms_intact_count": rollback_arms,
            "python_aes256_decrypt_ok": crypto_ok,
        }
        client.close()
    except Exception as e:
        mongo_info["error"] = str(e)

    # 4. Redis & API ports
    redis_ok = check_tcp("127.0.0.1", 6379)
    api_port_up = check_tcp("127.0.0.1", 4000)

    # 5. Drive credentials & local 136 .txt
    cred_dir = ROOT_DIR / "config" / "credentials"
    has_google_token = (cred_dir / "google_token.json").exists()
    txt_dir = ROOT_DIR / "data" / "collected_accounts_txt"
    txt_files = list(txt_dir.rglob("*.txt")) if txt_dir.exists() else []

    # 6. Checker Header Pool & Proxy Pool
    hdr_mgr = HeaderPoolManager()
    prx_mgr = ProxyManager()

    # 7. Reference Ecosystem Detection (Read-Only)
    mmo_suite_dir = ROOT_DIR.parent / "mmo-automation-suite"
    oauth_ref_dir = ROOT_DIR / "Outlook-Oauth-GetToken-main"

    report = {
        "ecosystem_version": "2.5.0",
        "overall_healthy": bool(root_ok and env_aligned and mongo_info.get("ok") and redis_ok and mongo_info.get("available_dead_mismatch", 1) == 0),
        "governance": {
            "root_8_files_ok": root_ok,
            "extra_or_missing_root_files": sorted(list(root_files ^ EXPECTED_ROOT_FILES)),
            "env_single_source_aligned": env_aligned,
            "mongodb_uri": root_uri,
        },
        "infrastructure": {
            "mongodb": mongo_info,
            "redis_6379_up": redis_ok,
            "redis_url": redis_url,
            "api_4000_up": api_port_up,
            "api_url": api_url,
            "api_key_set": bool(api_key),
        },
        "integrations_and_tools": {
            "google_drive_token_present": has_google_token,
            "collected_txt_files": len(txt_files),
            "shopee_header_pool_count": len(hdr_mgr.headers_list),
            "proxy_pool": prx_mgr.get_health_summary(),
            "apps_script_present": (ROOT_DIR / "apps-script" / "Code.gs").exists(),
        },
        "reference_ecosystem": {
            "mmo_automation_suite_detected": mmo_suite_dir.exists(),
            "mmo_suite_apps": sorted([p.name for p in (mmo_suite_dir / "apps").iterdir() if p.is_dir()]) if (mmo_suite_dir / "apps").exists() else [],
            "outlook_oauth_ref_present": oauth_ref_dir.exists(),
        },
    }

    if quick:
        print(
            f"[HEALTH] overall={report['overall_healthy']} | db={db_name} ({mongo_info.get('accounts', 0):,} accs, "
            f"{mongo_info.get('mail_oauth2_tokens', 0):,} oauth2) | redis={redis_ok} | env_sync={env_aligned} | root8={root_ok}"
        )
    else:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="ARMS Enterprise V2.5 Ecosystem Health Check (Read-Only)")
    parser.add_argument("--quick", action="store_true", help="In 1 dòng tóm tắt ngắn gọn")
    args = parser.parse_args()
    res = run_health_check(quick=args.quick)
    sys.exit(0 if res["overall_healthy"] else 1)
