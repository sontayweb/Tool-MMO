"""
arms_cli.py — ARMS Enterprise V2.5 Unified Python Ecosystem CLI.

Single entry point for all ARMS automation & verification workers:
  - `python apps/shopee-checker/arms_cli.py status`
  - `python apps/shopee-checker/arms_cli.py shopee-sync [--concurrency 2 --proxy-file ...]`
  - `python apps/shopee-checker/arms_cli.py mail-harvest [--target ivs_pending --limit 50 --workers 3]`
  - `python apps/shopee-checker/arms_cli.py mail-health [--limit 200 --bridge-otp TikTok]`
  - `python apps/shopee-checker/arms_cli.py ivs-unlock [--limit 395 --workers 8]`
  - `python apps/shopee-checker/arms_cli.py cookie-keepalive [--limit 100]`
  - `python apps/shopee-checker/arms_cli.py tiktok-check [--limit 100]`
"""
import argparse
import json
import sys
from pathlib import Path

import pymongo

BASE_DIR = Path(__file__).resolve().parent
if str(BASE_DIR) not in sys.path:
    sys.path.insert(0, str(BASE_DIR))

from checker_engine.arms_config import get_arms_api_config, get_arms_mongo_config
from checker_engine.header_pool import HeaderPoolManager
from checker_engine.proxy_manager import ProxyManager


def cmd_status(_args) -> int:
    mongo_uri, db_name = get_arms_mongo_config()
    api_url, api_key = get_arms_api_config()

    client = pymongo.MongoClient(mongo_uri, serverSelectionTimeoutMS=4000)
    db = client[db_name]
    col = db["accounts"]

    by_platform = {
        r["_id"]: r["c"]
        for r in col.aggregate([{"$group": {"_id": "$platform", "c": {"$sum": 1}}}])
    }
    by_health = {
        r["_id"] or "UNKNOWN": r["c"]
        for r in col.aggregate([{"$group": {"_id": "$health_status", "c": {"$sum": 1}}}])
    }
    oauth_total = col.count_documents({"custom_metadata.mail_oauth2.refresh_token": {"$exists": True, "$ne": ""}})
    ivs_with_token = col.count_documents({
        "platform": "SHOPEE",
        "health_status": "IVS_PENDING",
        "status": {"$nin": ["SOLD", "USED"]},
        "custom_metadata.mail_oauth2.refresh_token": {"$exists": True, "$ne": ""},
    })
    shopee_cookies = col.count_documents({
        "platform": "SHOPEE",
        "status": {"$nin": ["SOLD", "USED"]},
        "$or": [{"cookie_enc": {"$ne": None}}, {"shopee_cookies_enc": {"$ne": None}}],
    })
    hdr_count = len(HeaderPoolManager().headers_list)
    prx_summary = ProxyManager().get_health_summary()

    report = {
        "arms_ecosystem_version": "4.0.0",
        "mongodb_db": db_name,
        "api_url": api_url,
        "api_key_configured": bool(api_key),
        "total_accounts": col.count_documents({}),
        "by_platform": by_platform,
        "by_health": by_health,
        "mail_oauth2_tokens": oauth_total,
        "shopee_ivs_ready_to_unlock_with_token": ivs_with_token,
        "shopee_accounts_with_cookie": shopee_cookies,
        "header_pool_loaded": hdr_count,
        "proxy_pool": prx_summary,
    }
    print(json.dumps(report, ensure_ascii=False, indent=2))
    client.close()
    return 0


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(prog="arms_cli", description="ARMS Enterprise V2.5 Unified Ecosystem CLI")
    sub = parser.add_subparsers(dest="command", required=True)

    sub.add_parser("status", help="Xem báo cáo tình trạng toàn hệ sinh thái (Read-Only)")

    p_sync = sub.add_parser("shopee-sync", help="Chạy Shopee Live-Checker Sync Worker (ARMS-E08/E10/E13)")
    p_sync.add_argument("--concurrency", type=int, default=2)
    p_sync.add_argument("--delay", type=float, default=0.8)
    p_sync.add_argument("--proxy-file", default="")
    p_sync.add_argument("--proxy-provider", default="")
    p_sync.add_argument("--proxy-api-key", default="")
    p_sync.add_argument("--scan-orders", action="store_true")
    p_sync.add_argument("--once", action="store_true")

    p_harv = sub.add_parser("mail-harvest", help="Thu Outlook OAuth2 Refresh Token & mở khóa Shopee IVS (ARMS-E11)")
    p_harv.add_argument("--target", choices=["ivs_pending", "all_hotmails", "mail_platform"], default="ivs_pending")
    p_harv.add_argument("--limit", type=int, default=10)
    p_harv.add_argument("--workers", type=int, default=2)
    p_harv.add_argument("--proxy-file", default="")
    p_harv.add_argument("--no-unlock-shopee", action="store_true")
    p_harv.add_argument("--dry-run", action="store_true")

    p_mail = sub.add_parser("mail-health", help="Kiểm tra sức khỏe & xoay vòng OAuth2 Refresh Token (ARMS-E14)")
    p_mail.add_argument("--limit", type=int, default=100)
    p_mail.add_argument("--workers", type=int, default=8)
    p_mail.add_argument("--only-unchecked", action="store_true")
    p_mail.add_argument("--bridge-otp", default="")
    p_mail.add_argument("--proxy-file", default="")
    p_mail.add_argument("--dry-run", action="store_true")

    p_ivs = sub.add_parser("ivs-unlock", help="Quét Graph API mở khóa Shopee IVS_PENDING đã có sẵn token (ARMS-E11)")
    p_ivs.add_argument("--limit", type=int, default=395)
    p_ivs.add_argument("--workers", type=int, default=8)
    p_ivs.add_argument("--use-browser", action="store_true")
    p_ivs.add_argument("--proxy-file", default="")
    p_ivs.add_argument("--dry-run", action="store_true")

    p_ck = sub.add_parser("cookie-keepalive", help="Nuôi Cookie Shopee sống & cập nhật Xu không cần Login (ARMS-E12)")
    p_ck.add_argument("--limit", type=int, default=50)
    p_ck.add_argument("--workers", type=int, default=4)
    p_ck.add_argument("--all-cookies", action="store_true")
    p_ck.add_argument("--proxy-file", default="")
    p_ck.add_argument("--dry-run", action="store_true")

    p_tt = sub.add_parser("tiktok-check", help="Kiểm tra sống/chết & follower kho tài khoản TikTok (ARMS-E17)")
    p_tt.add_argument("--limit", type=int, default=50)
    p_tt.add_argument("--workers", type=int, default=5)
    p_tt.add_argument("--all", action="store_true")
    p_tt.add_argument("--proxy-file", default="")
    p_tt.add_argument("--dry-run", action="store_true")

    args = parser.parse_args(argv)

    if args.command == "status":
        return cmd_status(args)
    if args.command == "shopee-sync":
        from shopee_arms_sync import ShopeeArmsSyncWorker

        w = ShopeeArmsSyncWorker(
            concurrency=args.concurrency,
            delay=args.delay,
            proxy_file=args.proxy_file or None,
            proxy_provider=args.proxy_provider or None,
            proxy_api_key=args.proxy_api_key or None,
            scan_orders=args.scan_orders,
        )
        w.run_once() if args.once else w.start_loop()
        return 0
    if args.command == "mail-harvest":
        from batch_mail_harvest import BatchMailHarvester

        h = BatchMailHarvester(workers=args.workers, proxy_file=args.proxy_file)
        h.run_batch(
            target=args.target,
            limit=args.limit,
            unlock_shopee=not args.no_unlock_shopee,
            dry_run=args.dry_run,
        )
        return 0
    if args.command == "mail-health":
        from mail_health_checker import MailHealthCheckerService

        s = MailHealthCheckerService(proxy_file=args.proxy_file, workers=args.workers)
        s.run(
            limit=args.limit,
            only_unchecked=args.only_unchecked,
            bridge_otp_platform=args.bridge_otp,
            dry_run=args.dry_run,
        )
        return 0
    if args.command == "ivs-unlock":
        from checker_engine.ivs_unlocker import run_ivs_token_unlock_batch

        res = run_ivs_token_unlock_batch(
            limit=args.limit,
            workers=args.workers,
            use_browser=args.use_browser,
            proxy_file=args.proxy_file,
            dry_run=args.dry_run,
        )
        print(json.dumps(res, ensure_ascii=False, indent=2))
        return 0
    if args.command == "cookie-keepalive":
        from cookie_keepalive import CookieKeepAliveService

        s = CookieKeepAliveService(proxy_file=args.proxy_file, workers=args.workers)
        s.run(only_live=not args.all_cookies, limit=args.limit, dry_run=args.dry_run)
        return 0
    if args.command == "tiktok-check":
        from tiktok_health_checker import TikTokHealthCheckerService

        s = TikTokHealthCheckerService(proxy_file=args.proxy_file, workers=args.workers)
        s.run(limit=args.limit, only_unknown=not args.all, dry_run=args.dry_run)
        return 0
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
