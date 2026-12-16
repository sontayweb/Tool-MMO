"""
check_real_stats.py — ARMS Enterprise V2.5 Live OAuth2 & Health Snapshot (Read-Only).
Automatically reads MONGODB_URI from root `.env` (`arms_v2`).
"""
import sys
from pathlib import Path
import pymongo

ROOT_DIR = Path(__file__).resolve().parents[2]
CHECKER_DIR = ROOT_DIR / "apps" / "shopee-checker"
if str(CHECKER_DIR) not in sys.path:
    sys.path.insert(0, str(CHECKER_DIR))

from checker_engine.arms_config import get_arms_mongo_config

uri, db_name = get_arms_mongo_config()
client = pymongo.MongoClient(uri, serverSelectionTimeoutMS=5000)
db = client[db_name]

total_tokens = db.accounts.count_documents({"custom_metadata.mail_oauth2.refresh_token": {"$exists": True, "$ne": ""}})
live_accounts = db.accounts.count_documents({"health_status": "LIVE"})
pending_ivs = db.accounts.count_documents({"health_status": "IVS_PENDING", "status": {"$nin": ["SOLD", "USED"]}})

print(f"Database               : {db_name}")
print(f"Tokens Active in DB    : {total_tokens:,}")
print(f"LIVE Accounts in DB    : {live_accounts:,}")
print(f"Remaining IVS_PENDING  : {pending_ivs:,}")

recent = list(
    db.accounts.find({"custom_metadata.mail_oauth2.refresh_token": {"$exists": True, "$ne": ""}})
    .sort("custom_metadata.mail_oauth2.harvested_at", -1)
    .limit(10)
)
print(f"\nLatest {len(recent)} accounts with mail_oauth2:")
for a in recent:
    em = a.get("email")
    h_stat = a.get("health_status")
    m_stat = a.get("mail_health_status")
    h_at = (a.get("custom_metadata") or {}).get("mail_oauth2", {}).get("harvested_at")
    print(f" - {a.get('platform'):6s} | {a.get('username'):18s} | {em} | health={h_stat} | mail={m_stat} | at={h_at}")
client.close()
