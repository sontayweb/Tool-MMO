"""
browser_launcher.py — ARMS Enterprise V4.0 Universal Playwright Chromium Launcher.

Solves missing Playwright bundled browser binaries on Windows/Linux workstations by
automatically falling back through:
  1. `ARMS_BROWSER_CHANNEL` env override (if configured)
  2. Bundled Playwright Chromium (`channel=None`)
  3. Installed Google Chrome (`channel="chrome"`)
  4. Installed Microsoft Edge (`channel="msedge"`)

Caches the first working channel per process so batch workers (mail-harvest, Auto-Heal,
IVS browser cookie capture) pay zero fallback penalty after the first launch.
"""
import os
from typing import Any, List, Optional

from checker_engine.logger import get_logger

logger = get_logger()

_UNSET = object()
_CACHED_CHANNEL: Any = _UNSET


def reset_cached_channel() -> None:
    """Reset cached channel (primarily for unit tests)."""
    global _CACHED_CHANNEL
    _CACHED_CHANNEL = _UNSET


def get_candidate_channels(explicit_channel: Optional[str] = None) -> List[Optional[str]]:
    """Build ordered, deduplicated list of Playwright Chromium channels to try."""
    raw: List[Optional[str]] = []
    if explicit_channel:
        raw.append(explicit_channel.strip() or None)
    if _CACHED_CHANNEL is not _UNSET:
        raw.append(_CACHED_CHANNEL)
    env_ch = (os.getenv("ARMS_BROWSER_CHANNEL") or "").strip()
    if env_ch:
        raw.append(env_ch)
    raw.extend([None, "chrome", "msedge"])

    seen = set()
    ordered: List[Optional[str]] = []
    for ch in raw:
        key = "__default__" if ch is None else ch.lower()
        if key not in seen:
            seen.add(key)
            ordered.append(ch)
    return ordered


def launch_chromium_sync(playwright_instance: Any, **launch_kwargs: Any) -> Any:
    """Launch Playwright Chromium synchronously with automatic Chrome / Edge fallback."""
    global _CACHED_CHANNEL
    explicit = launch_kwargs.pop("channel", None)
    candidates = get_candidate_channels(explicit)
    last_err: Optional[Exception] = None

    for ch in candidates:
        kwargs = dict(launch_kwargs)
        if ch:
            kwargs["channel"] = ch
        try:
            browser = playwright_instance.chromium.launch(**kwargs)
            if _CACHED_CHANNEL is _UNSET:
                _CACHED_CHANNEL = ch
                if ch:
                    logger.info(f"🌐 [BrowserLauncher] Tự động chuyển sang trình duyệt hệ thống: channel='{ch}'")
            return browser
        except Exception as e:
            last_err = e
            label = ch or "bundled-chromium"
            logger.debug(f"[BrowserLauncher] Không khởi chạy được '{label}': {str(e)[:120]}")

    raise RuntimeError(
        f"Không thể khởi chạy trình duyệt Chromium (đã thử: {candidates}). Lỗi cuối: {last_err}"
    ) from last_err


async def launch_chromium_async(playwright_instance: Any, **launch_kwargs: Any) -> Any:
    """Launch Playwright Chromium asynchronously with automatic Chrome / Edge fallback."""
    global _CACHED_CHANNEL
    explicit = launch_kwargs.pop("channel", None)
    candidates = get_candidate_channels(explicit)
    last_err: Optional[Exception] = None

    for ch in candidates:
        kwargs = dict(launch_kwargs)
        if ch:
            kwargs["channel"] = ch
        try:
            browser = await playwright_instance.chromium.launch(**kwargs)
            if _CACHED_CHANNEL is _UNSET:
                _CACHED_CHANNEL = ch
                if ch:
                    logger.info(f"🌐 [BrowserLauncher] Tự động chuyển sang trình duyệt hệ thống (async): channel='{ch}'")
            return browser
        except Exception as e:
            last_err = e
            label = ch or "bundled-chromium"
            logger.debug(f"[BrowserLauncher] Không khởi chạy được '{label}' (async): {str(e)[:120]}")

    raise RuntimeError(
        f"Không thể khởi chạy trình duyệt Chromium async (đã thử: {candidates}). Lỗi cuối: {last_err}"
    ) from last_err
