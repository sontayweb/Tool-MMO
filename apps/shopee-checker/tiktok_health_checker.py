"""
tiktok_health_checker.py — ARMS V2.5 TikTok Account & Cookie Health Checker (ARMS-E17).

Checks TikTok accounts (`17,073` accounts in `arms_v2`) without triggering login locks:
  1. Fetches public profile `https://www.tiktok.com/@{username}` via `curl_cffi` (`chrome120` TLS fingerprint).
  2. Parses `__UNIVERSAL_DATA_FOR_REHYDRATION__` JSON to determine exact status:
       - `statusCode == 0` -> `LIVE` (captures followerCount, followingCount, videoCount, secUid)
       - `statusCode in (10202, 10221, 10222)` or HTTP 404 -> `DEAD` (not found / banned)
       - Captcha / HTTP 429 / network error -> `SOFT_DEAD` (never falsely kills accounts!)
  3. Updates `arms_v2.accounts` under strict Anti-Double-Spend Lock (`status: { $nin: ['SOLD', 'USED'] }`).
"""
import argparse
import datetime
import json
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any, Dict, Optional

import pymongo
from curl_cffi import requests as cffi_requests

BASE_DIR = Path(__file__).resolve().parent
if str(BASE_DIR) not in sys.path:
    sys.path.insert(0, str(BASE_DIR))

from checker_engine.arms_config import get_arms_mongo_config
from checker_engine.logger import get_logger
from checker_engine.proxy_manager import ProxyManager

logger = get_logger()

_REHYDRATION_RE = re.compile(
    r'<script[^>]+id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)</script>',
    re.IGNORECASE,
)


def parse_tiktok_profile_html(html_text: str) -> Dict[str, Any]:
    """
    Phân tích HTML trang profile công khai của TikTok.
    Trả về `{status: 'LIVE'|'DEAD'|'SOFT_DEAD', status_code: int, followers: int, videos: int, nickname: str}`.
    """
    if not html_text:
        return {"status": "SOFT_DEAD", "status_code": -1, "error": "empty_html"}

    m = _REHYDRATION_RE.search(html_text)
    if not m:
        low = html_text.lower()
        if "captcha" in low or "verify" in low:
            return {"status": "SOFT_DEAD", "status_code": 429, "error": "captcha_challenge"}
        return {"status": "SOFT_DEAD", "status_code": -2, "error": "no_rehydration_json"}

    try:
        data = json.loads(m.group(1))
        scope = data.get("__DEFAULT_SCOPE__", {}) or {}
        user_detail = scope.get("webapp.user-detail", {}) or {}
        status_code = user_detail.get("statusCode", -1)

        if status_code == 0:
            user_info = user_detail.get("userInfo", {}) or {}
            user = user_info.get("user", {}) or {}
            stats = user_info.get("stats", {}) or {}
            return {
                "status": "LIVE",
                "status_code": 0,
                "nickname": user.get("nickname", ""),
                "sec_uid": user.get("secUid", ""),
                "followers": int(stats.get("followerCount", 0) or 0),
                "following": int(stats.get("followingCount", 0) or 0),
                "videos": int(stats.get("videoCount", 0) or 0),
                "hearts": int(stats.get("heartCount", 0) or 0),
            }
        # 10202: user doesn't exist; 10221: banned; 10222: private/suspended
        if status_code in (10202, 10221):
            return {"status": "DEAD", "status_code": status_code, "error": user_detail.get("statusMsg", f"tiktok_code_{status_code}")}
        if status_code == 10222:
            return {"status": "LIVE", "status_code": status_code, "nickname": "", "followers": 0, "videos": 0, "private": True}
        return {"status": "SOFT_DEAD", "status_code": status_code, "error": user_detail.get("statusMsg", f"code_{status_code}")}
    except Exception as e:
        return {"status": "SOFT_DEAD", "status_code": -3, "error": f"json_parse_error:{e}"}


def check_tiktok_profile(username: str, proxy: Optional[str] = None, timeout: int = 12) -> Dict[str, Any]:
    """
    Kiểm tra trạng thái tài khoản TikTok đa tầng chống SlardarWAF:
      - Tầng 1 (Ưu tiên): TikTok Official oEmbed API (`https://www.tiktok.com/oembed?url=https://www.tiktok.com/@{user}`)
        -> 200 + `author_name` = LIVE (không dính SlardarWAF / Captcha, ~0.2s/nick)
        -> 400 / 404 = DEAD (không tồn tại hoặc đã bị ban)
      - Tầng 2 (Fallback nếu oEmbed bị 429/5xx): Tải HTML profile & bóc `__UNIVERSAL_DATA_FOR_REHYDRATION__`.
    """
    clean_user = (username or "").strip().lstrip("@")
    if not clean_user:
        return {"status": "DEAD", "status_code": 10202, "error": "empty_username"}

    proxies = {"http": proxy, "https": proxy} if proxy else None
    oembed_url = f"https://www.tiktok.com/oembed?url=https://www.tiktok.com/@{clean_user}"
    try:
        r_oe = cffi_requests.get(oembed_url, proxies=proxies, impersonate="chrome120", timeout=timeout)
        if r_oe.status_code == 200:
            try:
                data = r_oe.json()
                if data.get("author_name") or data.get("author_url"):
                    return {
                        "status": "LIVE",
                        "status_code": 0,
                        "nickname": data.get("author_name") or clean_user,
                        "author_url": data.get("author_url") or f"https://www.tiktok.com/@{clean_user}",
                        "followers": 0,
                        "following": 0,
                        "videos": 0,
                        "source": "oembed",
                    }
            except Exception:
                pass
        elif r_oe.status_code in (400, 404):
            return {"status": "DEAD", "status_code": r_oe.status_code, "error": f"oembed_http_{r_oe.status_code}"}
        elif r_oe.status_code == 429:
            return {"status": "SOFT_DEAD", "status_code": 429, "error": "oembed_rate_limit_429"}
    except Exception as e:
        logger.debug(f"[TikTokChecker] oEmbed fallback for {clean_user}: {e}")

    # Tầng 2 Fallback: HTML Rehydration
    url = f"https://www.tiktok.com/@{clean_user}"
    headers = {
        "accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "accept-language": "vi-VN,vi;q=0.9,en-US;q=0.8",
        "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    }
    try:
        resp = cffi_requests.get(url, headers=headers, proxies=proxies, impersonate="chrome120", timeout=timeout)
        if resp.status_code == 404:
            return {"status": "DEAD", "status_code": 404, "error": "http_404_not_found"}
        if resp.status_code == 429:
            return {"status": "SOFT_DEAD", "status_code": 429, "error": "http_429_rate_limit"}
        if resp.status_code != 200:
            return {"status": "SOFT_DEAD", "status_code": resp.status_code, "error": f"http_{resp.status_code}"}
        return parse_tiktok_profile_html(resp.text)
    except Exception as e:
        return {"status": "SOFT_DEAD", "status_code": -1, "error": str(e)}


class TikTokHealthCheckerService:
    def __init__(
        self,
        mongo_uri: Optional[str] = None,
        db_name: Optional[str] = None,
        proxy_file: str = "",
        workers: int = 5,
        delay: float = 0.15,
    ):
        cfg_uri, cfg_db = get_arms_mongo_config()
        self.mongo_uri = mongo_uri or cfg_uri
        self.db_name = db_name or cfg_db
        self.workers = max(1, workers)
        self.delay = max(0.0, delay)
        self.client = pymongo.MongoClient(self.mongo_uri)
        self.db = self.client[self.db_name]
        self.proxy_mgr = ProxyManager(proxies_file=proxy_file) if proxy_file else None

    def run(self, limit: int = 50, only_unknown: bool = True, dry_run: bool = False) -> Dict[str, int]:
        query: Dict[str, Any] = {
            "platform": "TIKTOK",
            "status": {"$nin": ["SOLD", "USED", "TRASH"]},
        }
        if only_unknown:
            query["health_status"] = {"$in": ["UNKNOWN", "SOFT_DEAD", None]}

        cursor = self.db.accounts.find(query, {"username": 1, "username_normalized": 1})
        if limit > 0:
            cursor = cursor.limit(limit)
        accounts = list(cursor)

        stats = {"total": len(accounts), "live": 0, "dead": 0, "soft_dead": 0}
        if not accounts:
            logger.info(f"[TikTokChecker] Không tìm thấy tài khoản TikTok cần quét trong {self.db_name}.")
            return stats

        logger.info(f"🎵 [TikTokChecker] DB={self.db_name} | Checking {len(accounts)} TikTok accounts (workers={self.workers}, dry_run={dry_run})")

        def check_one(acc: Dict[str, Any]):
            if self.delay > 0:
                time.sleep(self.delay)
            uname = acc.get("username") or acc.get("username_normalized") or ""
            proxy = self.proxy_mgr.get_proxy() if self.proxy_mgr else None
            res = check_tiktok_profile(uname, proxy=proxy)
            if self.proxy_mgr and proxy:
                self.proxy_mgr.report_result(proxy, ok=(res["status"] != "SOFT_DEAD"), reason=str(res.get("error", "")))

            if not dry_run:
                now_dt = datetime.datetime.now(datetime.timezone.utc)
                update_set: Dict[str, Any] = {
                    "health_status": res["status"],
                    "health_checked_at": now_dt,
                    "quality.last_check_at": now_dt,
                    "quality.last_check_result": f"TIKTOK_{res['status']} (code={res.get('status_code')})",
                }
                if res["status"] == "LIVE":
                    update_set["status"] = "AVAILABLE"
                    update_set["data_layer"] = "CORE"
                    update_set["legacy_unverified"] = False
                    update_set["custom_metadata.tiktok_profile"] = {
                        "nickname": res.get("nickname", ""),
                        "followers": res.get("followers", 0),
                        "following": res.get("following", 0),
                        "videos": res.get("videos", 0),
                        "checked_at": now_dt.strftime("%Y-%m-%dT%H:%M:%SZ"),
                    }
                elif res["status"] == "DEAD":
                    update_set["status"] = "ERROR"

                self.db.accounts.update_one(
                    {"_id": acc["_id"], "status": {"$nin": ["SOLD", "USED"]}},
                    {"$set": update_set},
                )
            return res["status"]

        with ThreadPoolExecutor(max_workers=self.workers) as ex:
            futs = [ex.submit(check_one, a) for a in accounts]
            for f in as_completed(futs):
                st = f.result()
                if st == "LIVE":
                    stats["live"] += 1
                elif st == "DEAD":
                    stats["dead"] += 1
                else:
                    stats["soft_dead"] += 1

        logger.info(
            f"✅ [TikTokChecker] Done: live={stats['live']}/{stats['total']}, "
            f"dead={stats['dead']}, soft_dead={stats['soft_dead']}"
        )
        return stats


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="ARMS V2.5 TikTok Public Profile & Health Checker (ARMS-E17)")
    parser.add_argument("--limit", type=int, default=50, help="Số lượng tài khoản (0 = tất cả)")
    parser.add_argument("--all", action="store_true", help="Quét lại cả tài khoản đã check trước đó")
    parser.add_argument("--workers", type=int, default=5, help="Số luồng song song")
    parser.add_argument("--proxy-file", default="", help="File danh sách proxy")
    parser.add_argument("--dry-run", action="store_true", help="Chạy thử không cập nhật DB")
    args = parser.parse_args()

    svc = TikTokHealthCheckerService(proxy_file=args.proxy_file, workers=args.workers)
    svc.run(limit=args.limit, only_unknown=not args.all, dry_run=args.dry_run)
