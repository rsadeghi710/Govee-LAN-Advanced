"""Official Govee Developer Platform API (OpenAPI v1) client.

All requests strictly target https://openapi.api.govee.com over HTTPS and keep
the user's Govee-API-Key strictly server-side (never logged or returned to clients).
"""

from __future__ import annotations

import asyncio
import logging
import uuid
from typing import Any

from aiohttp import ClientError, ClientSession, ClientTimeout

_LOGGER = logging.getLogger(__name__)

GOVEE_API_BASE = "https://openapi.api.govee.com/router/api/v1"
DEVICES_URL = f"{GOVEE_API_BASE}/user/devices"
CONTROL_URL = f"{GOVEE_API_BASE}/device/control"
SCENES_URL = f"{GOVEE_API_BASE}/device/scenes"
DIY_SCENES_URL = f"{GOVEE_API_BASE}/device/diy-scenes"
STATE_URL = f"{GOVEE_API_BASE}/device/state"

DEFAULT_TIMEOUT = ClientTimeout(total=15)


class GoveeCloudError(Exception):
    """Raised when the official Govee Platform API returns an error."""


def hex_to_rgb_int(hex_color: str) -> int:
    """Convert #RRGGBB hex string to Govee OpenAPI 24-bit integer (0..16777215)."""
    cleaned = (hex_color or "#FFB86C").strip().lstrip("#")
    if len(cleaned) == 3:
        cleaned = "".join(c * 2 for c in cleaned)
    if len(cleaned) != 6:
        return (255 << 16) | (184 << 8) | 108
    try:
        val = int(cleaned, 16)
    except ValueError:
        return (255 << 16) | (184 << 8) | 108
    return max(0, min(0xFFFFFF, val))


def parse_capabilities(capabilities: list[dict[str, Any]]) -> dict[str, Any]:
    """Extract segment counts, color temp range, and snapshots from /user/devices capabilities."""
    parsed: dict[str, Any] = {
        "has_power": False,
        "has_brightness": False,
        "has_color_rgb": False,
        "has_color_temp": False,
        "has_segmented_rgb": False,
        "has_segmented_brightness": False,
        "segment_count": 1,
        "segment_min": 0,
        "segment_max": 0,
        "min_kelvin": 2200,
        "max_kelvin": 6500,
        "snapshots": [],
    }
    for cap in capabilities or []:
        if not isinstance(cap, dict):
            continue
        cap_type = str(cap.get("type") or "")
        instance = str(cap.get("instance") or "")
        params = cap.get("parameters") or {}

        if cap_type == "devices.capabilities.on_off" and instance == "powerSwitch":
            parsed["has_power"] = True
        elif cap_type == "devices.capabilities.range" and instance == "brightness":
            parsed["has_brightness"] = True
        elif cap_type == "devices.capabilities.color_setting" and instance == "colorRgb":
            parsed["has_color_rgb"] = True
        elif cap_type == "devices.capabilities.color_setting" and instance == "colorTemperatureK":
            parsed["has_color_temp"] = True
            rng = params.get("range") or {}
            if isinstance(rng.get("min"), int):
                parsed["min_kelvin"] = max(2000, rng["min"])
            if isinstance(rng.get("max"), int):
                parsed["max_kelvin"] = min(9000, rng["max"])
        elif cap_type == "devices.capabilities.segment_color_setting" and instance in (
            "segmentedColorRgb",
            "segmentedBrightness",
        ):
            is_rgb = instance == "segmentedColorRgb"
            if is_rgb:
                parsed["has_segmented_rgb"] = True
            else:
                parsed["has_segmented_brightness"] = True
            for field in params.get("fields") or []:
                if isinstance(field, dict) and field.get("fieldName") == "segment":
                    er = field.get("elementRange") or {}
                    sz = field.get("size") or {}
                    mn = int(er.get("min", 0))
                    mx = int(er.get("max", 0))
                    sz_max = int(sz.get("max", 0)) if isinstance(sz.get("max"), int) else 0
                    if mx >= mn:
                        # Prefer segmentedColorRgb range (H60A1 exposes 0..12 for color, 0..14 for brightness)
                        if is_rgb or not parsed["has_segmented_rgb"]:
                            eff_count = mx - mn + 1
                            if sz_max > 0:
                                eff_count = min(eff_count, sz_max)
                            parsed["segment_min"] = mn
                            parsed["segment_max"] = mn + eff_count - 1
                            parsed["segment_count"] = eff_count
        elif cap_type in (
            "devices.capabilities.dynamic_scene",
            "devices.capabilities.diy_color_setting",
        ) and instance in ("snapshot", "diyScene", "lightScene"):
            kind = "snapshot" if instance == "snapshot" else ("diy" if instance == "diyScene" else "scene")
            for opt in params.get("options") or []:
                if isinstance(opt, dict) and opt.get("name") and opt.get("value") is not None:
                    parsed["snapshots"].append(
                        {
                            "name": str(opt["name"]),
                            "kind": kind,
                            "type": cap_type,
                            "instance": instance,
                            "value": opt["value"],
                        }
                    )
    return parsed


class GoveeCloudClient:
    """Async client for the official Govee Developer Platform API v1."""

    def __init__(self, session: ClientSession) -> None:
        self._session = session
        self._api_key: str = ""
        self._send_lock = asyncio.Lock()
        self.last_error: str | None = None
        self.requests_sent: int = 0
        self.last_status_code: int | None = None

    def set_api_key(self, api_key: str) -> None:
        self._api_key = (api_key or "").strip()

    def has_api_key(self) -> bool:
        return bool(self._api_key)

    def get_status(self) -> dict[str, Any]:
        return {
            "configured": self.has_api_key(),
            "last_error": self.last_error,
            "requests_sent": self.requests_sent,
            "last_status_code": self.last_status_code,
        }

    def _headers(self) -> dict[str, str]:
        if not self._api_key:
            raise GoveeCloudError("Govee API key is not configured.")
        return {
            "Content-Type": "application/json",
            "Govee-API-Key": self._api_key,
        }

    async def _request(
        self, method: str, url: str, payload: dict[str, Any] | None = None
    ) -> dict[str, Any]:
        if not url.startswith(GOVEE_API_BASE):
            raise GoveeCloudError("Invalid Govee API endpoint.")
        try:
            async with self._session.request(
                method,
                url,
                headers=self._headers(),
                json=payload,
                timeout=DEFAULT_TIMEOUT,
            ) as resp:
                self.requests_sent += 1
                self.last_status_code = resp.status
                if resp.status == 401:
                    msg = "Invalid Govee API key (HTTP 401). Double-check the key from the Govee Home app."
                    self.last_error = msg
                    raise GoveeCloudError(msg)
                if resp.status == 429:
                    msg = "Govee's Cloud API limits each light to ~10 commands/minute (HTTP 429). Wait ~15 seconds and try again."
                    self.last_error = msg
                    raise GoveeCloudError(msg)
                if resp.status >= 400:
                    msg = f"Govee API returned HTTP {resp.status}."
                    self.last_error = msg
                    raise GoveeCloudError(msg)
                data = await resp.json(content_type=None)
                if not isinstance(data, dict):
                    msg = "Unexpected response format from Govee API."
                    self.last_error = msg
                    raise GoveeCloudError(msg)
                code = data.get("code")
                if code is not None and int(code) != 200:
                    err_text = str(data.get("message") or data.get("msg") or f"API error {code}")
                    self.last_error = err_text
                    raise GoveeCloudError(err_text)
                self.last_error = None
                return data
        except GoveeCloudError:
            raise
        except (ClientError, asyncio.TimeoutError, ValueError) as err:
            msg = f"Could not reach Govee Platform API: {err}"
            self.last_error = msg
            raise GoveeCloudError(msg) from err

    async def async_get_devices(self) -> list[dict[str, Any]]:
        """Fetch all Govee devices registered to the user's API key."""
        resp = await self._request("GET", DEVICES_URL)
        items = resp.get("data") or []
        results: list[dict[str, Any]] = []
        for item in items:
            if not isinstance(item, dict):
                continue
            sku = str(item.get("sku") or "").strip().upper()
            device_id = str(item.get("device") or "").strip()
            name = str(item.get("deviceName") or sku or device_id).strip()
            dev_type = str(item.get("type") or "")
            if not sku or not device_id:
                continue
            caps = parse_capabilities(item.get("capabilities") or [])
            results.append(
                {
                    "sku": sku,
                    "device": device_id,
                    "deviceName": name,
                    "type": dev_type,
                    "capabilities": caps,
                }
            )
        return results

    @staticmethod
    def _extract_scene_options(resp: dict[str, Any], default_kind: str) -> list[dict[str, Any]]:
        """Extract dynamic/DIY/snapshot options from either payload.capabilities or data.capabilities."""
        container = resp.get("payload") or resp.get("data") or {}
        if not isinstance(container, dict):
            return []
        scenes: list[dict[str, Any]] = []
        for cap in container.get("capabilities") or []:
            if not isinstance(cap, dict):
                continue
            cap_type = str(
                cap.get("type")
                or (
                    "devices.capabilities.diy_color_setting"
                    if default_kind == "diy"
                    else "devices.capabilities.dynamic_scene"
                )
            )
            instance = str(cap.get("instance") or ("diyScene" if default_kind == "diy" else "lightScene"))
            kind = (
                "diy"
                if instance == "diyScene" or "diy" in cap_type.lower()
                else ("snapshot" if instance == "snapshot" else default_kind)
            )
            for opt in (cap.get("parameters") or {}).get("options") or []:
                if isinstance(opt, dict) and opt.get("name") and opt.get("value") is not None:
                    scenes.append(
                        {
                            "name": str(opt["name"]),
                            "kind": kind,
                            "type": cap_type,
                            "instance": instance,
                            "value": opt["value"],
                        }
                    )
        return scenes

    async def async_get_scenes(self, sku: str, device_id: str) -> list[dict[str, Any]]:
        """Fetch official dynamic light scenes (lightScene) for one device."""
        body = {
            "requestId": str(uuid.uuid4()),
            "payload": {"sku": sku, "device": device_id},
        }
        try:
            resp = await self._request("POST", SCENES_URL, body)
        except GoveeCloudError as err:
            _LOGGER.debug("Could not fetch scenes for %s (%s): %s", sku, device_id, err)
            return []
        return self._extract_scene_options(resp, "scene")

    async def async_get_diy_scenes(self, sku: str, device_id: str) -> list[dict[str, Any]]:
        """Fetch user-created DIY scenes (diyScene) from the Govee Home app."""
        body = {
            "requestId": str(uuid.uuid4()),
            "payload": {"sku": sku, "device": device_id},
        }
        try:
            resp = await self._request("POST", DIY_SCENES_URL, body)
        except GoveeCloudError as err:
            _LOGGER.debug("Could not fetch DIY scenes for %s (%s): %s", sku, device_id, err)
            return []
        return self._extract_scene_options(resp, "diy")

    async def async_send_capability(
        self,
        sku: str,
        device_id: str,
        cap_type: str,
        instance: str,
        value: Any,
    ) -> dict[str, Any]:
        """Send one validated capability command to /router/api/v1/device/control."""
        body = {
            "requestId": str(uuid.uuid4()),
            "payload": {
                "sku": str(sku).strip().upper(),
                "device": str(device_id).strip(),
                "capability": {
                    "type": cap_type,
                    "instance": instance,
                    "value": value,
                },
            },
        }
        async with self._send_lock:
            return await self._request("POST", CONTROL_URL, body)

    async def async_set_power(self, sku: str, device_id: str, on: bool) -> dict[str, Any]:
        return await self.async_send_capability(
            sku, device_id, "devices.capabilities.on_off", "powerSwitch", 1 if on else 0
        )

    async def async_set_brightness(self, sku: str, device_id: str, brightness: int) -> dict[str, Any]:
        val = max(1, min(100, int(brightness)))
        return await self.async_send_capability(
            sku, device_id, "devices.capabilities.range", "brightness", val
        )

    async def async_set_color_rgb(self, sku: str, device_id: str, hex_color: str) -> dict[str, Any]:
        return await self.async_send_capability(
            sku,
            device_id,
            "devices.capabilities.color_setting",
            "colorRgb",
            hex_to_rgb_int(hex_color),
        )

    async def async_set_color_temp(self, sku: str, device_id: str, kelvin: int) -> dict[str, Any]:
        val = max(2000, min(9000, int(kelvin)))
        return await self.async_send_capability(
            sku, device_id, "devices.capabilities.color_setting", "colorTemperatureK", val
        )

    async def async_set_segment_brightness(
        self, sku: str, device_id: str, segments: list[int], brightness: int
    ) -> dict[str, Any]:
        clean_segs = sorted({max(0, min(39, int(s))) for s in segments})
        if not clean_segs:
            return {}
        val = max(0, min(100, int(brightness)))
        return await self.async_send_capability(
            sku,
            device_id,
            "devices.capabilities.segment_color_setting",
            "segmentedBrightness",
            {"segment": clean_segs, "brightness": val},
        )

    async def async_set_segment_colors(
        self,
        sku: str,
        device_id: str,
        segment_colors: list[str],
        segment_min: int = 0,
        segment_max: int = 12,
        *,
        only_indices: list[int] | None = None,
        max_groups: int = 6,
    ) -> int:
        """Group segments with the same color into minimal official segmentedColorRgb calls.

        When `only_indices` is provided (e.g. user clicked 1–3 segments), sends ONLY those
        changed segments (1 API call instead of 13). When a full multi-color ring has more
        than `max_groups` unique colors, merges nearest colors into at most `max_groups`
        bands so Govee's OpenAPI rate limit is never tripped on a single click.
        """
        max_allowed = max(segment_min, segment_max)
        allowed_idx = set(only_indices) if only_indices is not None else None
        pairs: list[tuple[int, int]] = []
        for idx, hex_color in enumerate(segment_colors):
            if allowed_idx is not None and idx not in allowed_idx:
                continue
            seg_idx = segment_min + idx
            if seg_idx > max_allowed:
                break
            pairs.append((seg_idx, hex_to_rgb_int(hex_color)))

        if not pairs:
            return 0

        grouped: dict[int, list[int]] = {}
        for seg_idx, rgb_int in pairs:
            grouped.setdefault(rgb_int, []).append(seg_idx)

        # Quantize down to at most `max_groups` evenly spaced representative colors when needed
        if max_groups > 0 and len(grouped) > max_groups:
            n = len(pairs)
            anchors = [
                pairs[min(n - 1, round(i * (n - 1) / max(1, max_groups - 1)))][1]
                for i in range(max_groups)
            ]
            # Deduplicate anchors while keeping order
            unique_anchors = list(dict.fromkeys(anchors))

            def _dist(c1: int, c2: int) -> int:
                dr = ((c1 >> 16) & 0xFF) - ((c2 >> 16) & 0xFF)
                dg = ((c1 >> 8) & 0xFF) - ((c2 >> 8) & 0xFF)
                db = (c1 & 0xFF) - (c2 & 0xFF)
                return dr * dr + dg * dg + db * db

            grouped = {}
            for seg_idx, rgb_int in pairs:
                nearest = min(unique_anchors, key=lambda a: _dist(rgb_int, a))
                grouped.setdefault(nearest, []).append(seg_idx)

        items = list(grouped.items())
        for idx, (rgb_int, segs) in enumerate(items):
            await self.async_send_capability(
                sku,
                device_id,
                "devices.capabilities.segment_color_setting",
                "segmentedColorRgb",
                {"segment": segs, "rgb": rgb_int},
            )
            if idx + 1 < len(items):
                await asyncio.sleep(0.12)
        return len(items)

    async def async_apply_scene(
        self, sku: str, device_id: str, scene: dict[str, Any]
    ) -> dict[str, Any]:
        """Trigger a synced Govee dynamic scene, DIY scene, or snapshot."""
        return await self.async_send_capability(
            sku,
            device_id,
            str(scene.get("type") or "devices.capabilities.dynamic_scene"),
            str(scene.get("instance") or "lightScene"),
            scene["value"],
        )
