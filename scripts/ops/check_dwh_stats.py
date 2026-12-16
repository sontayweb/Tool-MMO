"""
check_dwh_stats.py — ARMS Enterprise V2.5 DWH Quick Stats Utility (Read-Only).
Automatically reads MONGODB_URI from root `.env` (`arms_v2`) — never hardcodes `"arms"`.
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

total_accounts = db.accounts.count_documents({})
by_platform = {r["_id"]: r["c"] for r in db.accounts.aggregate([{"$group": {"_id": "$platform", "c": {"$sum": 1}}}])}
by_health = {r["_id"] or "UNKNOWN": r["c"] for r in db.accounts.aggregate([{"$group": {"_id": "$health_status", "c": {"$sum": 1}}}])}

hotmails = db.accounts.count_documents({"email": {"$regex": r"@(hotmail|outlook|live)\.", "$options": "i"}})
hotmails_token_active = db.accounts.count_documents({"custom_metadata.mail_oauth2.refresh_token": {"$exists": True, "$ne": ""}})
hotmails_pending = db.accounts.count_documents({
    "email": {"$regex": r"@(hotmail|outlook|live)\.", "$options": "i"},
    "status": {"$nin": ["SOLD", "USED"]},
    "custom_metadata.mail_oauth2.refresh_token": {"$exists": False},
})
ivs_pending = db.accounts.count_documents({"platform": "SHOPEE", "health_status": "IVS_PENDING", "status": {"$nin": ["SOLD", "USED"]}})
ivs_ready_with_token = db.accounts.count_documents({
    "platform": "SHOPEE",
    "health_status": "IVS_PENDING",
    "status": {"$nin": ["SOLD", "USED"]},
    "custom_metadata.mail_oauth2.refresh_token": {"$exists": True, "$ne": ""},
})

print(f"=== ARMS Enterprise V2.5 DWH Stats ({db_name}) ===")
print(f"Total Clean Accounts   : {total_accounts:,}")
print(f"By Platform            : {by_platform}")
print(f"By Health              : {by_health}")
print(f"Hotmail/Outlook Total  : {hotmails:,}")
print(f"OAuth2 Tokens Stored   : {hotmails_token_active:,}")
print(f"Hotmail Pending Harvest: {hotmails_pending:,}")
print(f"Shopee IVS_PENDING     : {ivs_pending:,} (Ready w/ OAuth2 Token: {ivs_ready_with_token:,})")
client.close()
