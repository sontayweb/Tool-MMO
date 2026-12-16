"""
proxy_manager.py — ARMS V2.5 Rotating Proxy Pool Manager (ARMS-E10).

Features:
  - Parses standard `ip:port`, `http://user:pass@ip:port`, `socks5://...`, AND MMO `ip:port:user:pass` format!
  - Supports Vietnamese 4G/Residential rotating providers: TMProxy, Shoplike, WWProxy, KiotProxy, Tinsoft.
  - Thread-safe per-proxy health scoring & automatic quarantine (cooldown 120s after 3 consecutive blocks/89/429).
  - Provides both sync (`rotate_ip_sync`, `force_rotate_on_error_sync`) and async (`rotate_ip`, `force_rotate_on_error`) APIs.
"""
import asyncio
import random
import threading
import time
from pathlib import Path
from typing import Dict, List, Optional

from curl_cffi import requests as cffi_requests

from checker_engine.config import PROXIES_PATH
from checker_engine.logger import get_logger

logger = get_logger()


def normalize_proxy_line(raw: str) -> Optional[str]:
    """
    Chuẩn hóa chuỗi proxy sang dạng URL hợp lệ:
      - `118.70.187.141:43658:ZBVtKp:fzYURw` -> `http://ZBVtKp:fzYURw@118.70.187.141:43658`
      - `118.70.187.141:43658`               -> `http://118.70.187.141:43658`
      - `user:pass@118.70.187.141:43658`     -> `http://user:pass@118.70.187.141:43658`
      - `socks5://user:pass@ip:port`         -> giữ nguyên
    """
    p = (raw or "").strip()
    if not p or p.startswith("#"):
        return None
    if p.startswith(("http://", "https://", "socks5://", "socks4://")):
        return p
    if "@" in p:
        return f"http://{p}"
    parts = p.split(":")
    if len(parts) == 4 and parts[1].isdigit():
        host, port, user, pwd = parts
        return f"http://{user}:{pwd}@{host}:{port}"
    if len(parts) == 2 and parts[1].isdigit():
        return f"http://{parts[0]}:{parts[1]}"
    return f"http://{p}"


class ProxyManager:
    PROVIDER_API = {
        "tmproxy": "https://tmproxy.com/api/proxy/get-new-proxy?api_key={api_key}",
        "shoplike": "http://proxy.shoplike.vn/Api/getNewProxy?access_token={api_key}",
        "wwproxy": "https://wwproxy.com/api/client/proxy/available?key={api_key}&provinceId=-1",
        "kiotproxy": "https://api.kiotproxy.com/api/v1/proxies/new?key={api_key}",
        "tinsoft": "http://proxy.tinsoftsv.com/api/changeProxy.php?key={api_key}",
    }

    def __init__(
        self,
        proxies_file: str | Path = PROXIES_PATH,
        rotate_provider: Optional[str] = None,
        rotate_api_key: Optional[str] = None,
        rotate_after_n_requests: int = 50,
        quarantine_threshold: int = 3,
        quarantine_cooldown_sec: float = 120.0,
    ):
        self.proxies_file = Path(proxies_file) if proxies_file else Path(PROXIES_PATH)
        self.proxies: List[str] = []
        self._current_idx = 0
        self._lock = threading.Lock()
        self.rotate_provider = rotate_provider.lower().strip() if rotate_provider else None
        self.rotate_api_key = rotate_api_key.strip() if rotate_api_key else None
        self.rotate_after_n = max(1, rotate_after_n_requests)
        self.quarantine_threshold = max(1, quarantine_threshold)
        self.quarantine_cooldown_sec = quarantine_cooldown_sec
        self._request_count = 0
        self._last_rotate_time = 0.0
        self.current_rotating_proxy: Optional[str] = None
        # Health state: proxy -> {"fails": int, "quarantined_until": float, "ok": int}
        self._health: Dict[str, Dict[str, float]] = {}
        self.load_proxies()

    def load_proxies(self) -> int:
        if not self.proxies_file.exists():
            self.proxies = []
            return 0

        try:
            with open(self.proxies_file, "r", encoding="utf-8") as f:
                raw_lines = f.readlines()

            formatted_proxies = []
            seen = set()
            for line in raw_lines:
                norm = normalize_proxy_line(line)
                if norm and norm not in seen:
                    seen.add(norm)
                    formatted_proxies.append(norm)

            with self._lock:
                self.proxies = formatted_proxies
                self._current_idx = 0
            logger.info(f"[ProxyManager] Đã tải {len(self.proxies)} proxies hợp lệ từ {self.proxies_file}.")
            return len(self.proxies)
        except Exception as e:
            logger.error(f"[ProxyManager] Lỗi khi nạp proxy: {e}")
            self.proxies = []
            return 0

    def has_proxies(self) -> bool:
        return bool(self.current_rotating_proxy or self.proxies or (self.rotate_provider and self.rotate_api_key))

    def _is_healthy(self, proxy: str, now: float) -> bool:
        st = self._health.get(proxy)
        if not st:
            return True
        return now >= st.get("quarantined_until", 0.0)

    def get_proxy(self) -> Optional[str]:
        with self._lock:
            if self.current_rotating_proxy:
                return self.current_rotating_proxy
            if not self.proxies:
                return None
            now = time.time()
            n = len(self.proxies)
            for _ in range(n):
                candidate = self.proxies[self._current_idx % n]
                self._current_idx += 1
                if self._is_healthy(candidate, now):
                    return candidate
            # Nếu toàn bộ đều đang bị cách ly, trả về proxy sắp hết hạn cách ly sớm nhất
            best = min(self.proxies, key=lambda p: self._health.get(p, {}).get("quarantined_until", 0.0))
            return best

    def get_random_proxy(self) -> Optional[str]:
        with self._lock:
            if self.current_rotating_proxy:
                return self.current_rotating_proxy
            if not self.proxies:
                return None
            now = time.time()
            healthy = [p for p in self.proxies if self._is_healthy(p, now)]
            return random.choice(healthy if healthy else self.proxies)

    def report_result(self, proxy: Optional[str], ok: bool, reason: str = "") -> None:
        """Cập nhật điểm tín nhiệm proxy; tự động cách ly 120s nếu lỗi liên tiếp >= threshold."""
        if not proxy:
            return
        with self._lock:
            st = self._health.setdefault(proxy, {"fails": 0, "ok": 0, "quarantined_until": 0.0})
            if ok:
                st["fails"] = 0
                st["ok"] += 1
                st["quarantined_until"] = 0.0
            else:
                st["fails"] += 1
                if st["fails"] >= self.quarantine_threshold:
                    st["quarantined_until"] = time.time() + self.quarantine_cooldown_sec
                    logger.warning(
                        f"[ProxyManager] 🚫 Cách ly proxy {proxy[:28]}... trong {self.quarantine_cooldown_sec:.0f}s "
                        f"(fails={int(st['fails'])}, reason={reason or 'blocked'})"
                    )

    def get_health_summary(self) -> Dict[str, int]:
        now = time.time()
        with self._lock:
            total = len(self.proxies)
            quarantined = sum(1 for p in self.proxies if not self._is_healthy(p, now))
            return {"total": total, "healthy": total - quarantined, "quarantined": quarantined}

    def _extract_proxy_from_response(self, resp) -> Optional[str]:
        try:
            json_data = resp.json()
            if isinstance(json_data, dict):
                data_obj = json_data.get("data") if isinstance(json_data.get("data"), dict) else json_data
                for key in ("https", "http", "proxy", "socks5"):
                    val = data_obj.get(key)
                    if isinstance(val, str) and val.strip():
                        return normalize_proxy_line(val)
        except Exception:
            pass
        return None

    def rotate_ip_sync(self) -> bool:
        """Gọi API xoay IP đồng bộ (an toàn cho ThreadPoolExecutor)."""
        if not self.rotate_provider or not self.rotate_api_key:
            return False
        url_template = self.PROVIDER_API.get(self.rotate_provider)
        if not url_template:
            logger.error(f"[ProxyManager] Nhà cung cấp không hợp lệ: {self.rotate_provider}")
            return False

        url = url_template.format(api_key=self.rotate_api_key)
        try:
            resp = cffi_requests.get(url, timeout=10)
            with self._lock:
                self._last_rotate_time = time.time()
            proxy_str = self._extract_proxy_from_response(resp)
            if proxy_str:
                with self._lock:
                    self.current_rotating_proxy = proxy_str
                logger.info(f"[ProxyManager] 🔄 Đã xoay proxy mới ({self.rotate_provider}): {proxy_str[:32]}...")
            else:
                logger.info(f"[ProxyManager] Kết quả xoay IP ({self.rotate_provider}): {resp.text[:100]}")
            return True
        except Exception as e:
            logger.error(f"[ProxyManager] Lỗi gọi API xoay IP ({self.rotate_provider}): {e}")
            return False

    def maybe_rotate_ip_sync(self) -> bool:
        if not self.rotate_provider or not self.rotate_api_key:
            return False
        with self._lock:
            self._request_count += 1
            should = self._request_count >= self.rotate_after_n
            if should:
                self._request_count = 0
        return self.rotate_ip_sync() if should else False

    def force_rotate_on_error_sync(self) -> bool:
        if not self.rotate_provider or not self.rotate_api_key:
            return False
        with self._lock:
            if time.time() - self._last_rotate_time < 5.0:
                return False
            self._last_rotate_time = time.time()
        logger.warning(f"[ProxyManager] Phát hiện Captcha/Rate-Limit. Đang xoay IP khẩn cấp ({self.rotate_provider})...")
        return self.rotate_ip_sync()

    async def maybe_rotate_ip(self) -> bool:
        return await asyncio.to_thread(self.maybe_rotate_ip_sync)

    async def force_rotate_on_error(self) -> bool:
        return await asyncio.to_thread(self.force_rotate_on_error_sync)

    async def rotate_ip(self) -> bool:
        return await asyncio.to_thread(self.rotate_ip_sync)
