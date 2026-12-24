"""Coordinator managing Govee Studio devices, Official Platform API, presets, and animations."""

from __future__ import annotations

import asyncio
import math
import time
import uuid
from datetime import datetime, timezone
from typing import Any, Callable

from homeassistant.core import HomeAssistant
from homeassistant.helpers.aiohttp_client import async_get_clientsession

from .const import COMMAND_PORT, DEFAULT_FPS, RAZER_KEEPALIVE_SECONDS
from .govee_cloud import GoveeCloudClient, GoveeCloudError
from .govee_lan import GoveeLanClient, hex_to_rgb, is_valid_ipv4
from .storage import GoveeStudioStore

SCENE_PREFIXES = {
    "scene": "Scene: ",
    "diy": "DIY: ",
    "snapshot": "Snapshot: ",
}


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _rgb_to_hex(r: float, g: float, b: float) -> str:
    return f"#{max(0, min(255, round(r))):02X}{max(0, min(255, round(g))):02X}{max(0, min(255, round(b))):02X}"


def _lerp_color(hex_a: str, hex_b: str, t: float) -> str:
    tt = max(0.0, min(1.0, t))
    ra, ga, ba = hex_to_rgb(hex_a)
    rb, gb, bb = hex_to_rgb(hex_b)
    return _rgb_to_hex(ra + (rb - ra) * tt, ga + (gb - ga) * tt, ba + (bb - ba) * tt)


def _resize_colors(colors: list[str], count: int, fallback: str = "#FFB86C") -> list[str]:
    if count <= 0:
        return []
    if not colors:
        return [fallback] * count
    if len(colors) == count:
        return list(colors)
    out: list[str] = []
    for i in range(count):
        pos = (i / max(1, count - 1)) * max(0, len(colors) - 1)
        out.append(colors[min(len(colors) - 1, round(pos))] or fallback)
    return out


def _norm_mac(val: str | None) -> str:
    return (val or "").upper().replace(":", "").replace("-", "").strip()


def format_scene_label(scene: dict[str, Any]) -> str:
    prefix = SCENE_PREFIXES.get(str(scene.get("kind") or "scene"), "Scene: ")
    return f"{prefix}{scene.get('name', '')}"


def sample_animation(
    animation: dict[str, Any], time_ms: float, seg_count: int = 13
) -> dict[str, Any]:
    """Interpolate ring colors, main color, and brightness at time_ms."""
    kfs = sorted(animation.get("keyframes") or [], key=lambda k: k.get("time_ms", 0))
    if not kfs:
        return {
            "ring_colors": ["#FFB86C"] * seg_count,
            "main_color": "#FFB86C",
            "ring_brightness": 80,
            "main_brightness": 80,
        }
    duration = max(500.0, float(animation.get("duration_ms", 6000)))
    loop = bool(animation.get("loop", True))
    wrapped = (time_ms % duration) if loop else max(0.0, min(duration, time_ms))
    if len(kfs) == 1:
        k = kfs[0]
        return {
            "ring_colors": _resize_colors(k.get("ring_colors", []), seg_count),
            "main_color": k.get("main_color", "#FFB86C"),
            "ring_brightness": int(k.get("ring_brightness", 80)),
            "main_brightness": int(k.get("main_brightness", 80)),
        }

    kf_a = kfs[-1]
    kf_b = kfs[0]
    seg_dur = duration - float(kf_a["time_ms"]) + float(kf_b["time_ms"])
    elapsed = (
        wrapped - float(kf_a["time_ms"])
        if wrapped >= float(kf_a["time_ms"])
        else duration - float(kf_a["time_ms"]) + wrapped
    )
    for i in range(len(kfs) - 1):
        t0 = float(kfs[i]["time_ms"])
        t1 = float(kfs[i + 1]["time_ms"])
        if t0 <= wrapped <= t1:
            kf_a, kf_b = kfs[i], kfs[i + 1]
            seg_dur = max(1.0, t1 - t0)
            elapsed = wrapped - t0
            break

    raw_t = max(0.0, min(1.0, elapsed / seg_dur))
    mode = animation.get("interpolation", "ease")
    if mode == "step":
        t = 0.0
    elif mode == "ease":
        t = 2 * raw_t * raw_t if raw_t < 0.5 else 1 - pow(-2 * raw_t + 2, 2) / 2
    elif mode == "wave":
        t = 0.5 - 0.5 * math.cos(raw_t * math.pi)
    else:
        t = raw_t

    ra = _resize_colors(kf_a.get("ring_colors", []), seg_count)
    rb = _resize_colors(kf_b.get("ring_colors", []), seg_count)
    if mode == "wave":
        shift = (wrapped / duration) * seg_count
        idx_shift = int(shift)
        frac = shift - idx_shift
        ring_out = []
        for i in range(seg_count):
            i0 = (i - idx_shift) % seg_count
            i1 = (i0 - 1) % seg_count
            c0 = _lerp_color(ra[i0], rb[i0], t)
            c1 = _lerp_color(ra[i1], rb[i1], t)
            ring_out.append(_lerp_color(c0, c1, frac))
    else:
        ring_out = [_lerp_color(ra[i], rb[i], t) for i in range(seg_count)]

    rb_val = int(round(kf_a["ring_brightness"] + (kf_b["ring_brightness"] - kf_a["ring_brightness"]) * t))
    mb_val = int(round(kf_a["main_brightness"] + (kf_b["main_brightness"] - kf_a["main_brightness"]) * t))
    return {
        "ring_colors": ring_out,
        "main_color": _lerp_color(kf_a["main_color"], kf_b["main_color"], t),
        "ring_brightness": rb_val,
        "main_brightness": mb_val,
    }


class GoveeStudioCoordinator:
    """Central runtime coordinator for devices, official Cloud API, presets, animations, and LAN UDP."""

    def __init__(self, hass: HomeAssistant, default_fps: int = DEFAULT_FPS) -> None:
        self.hass = hass
        self.default_fps = max(1, min(20, int(default_fps)))
        self._store = GoveeStudioStore(hass)
        self.data: dict[str, Any] = {
            "devices": [],
            "presets": [],
            "animations": [],
            "cloud_api_key": "",
            "cloud_last_sync": None,
        }
        self.lan = GoveeLanClient(hass.loop, on_discovered=self._on_udp_discovered)
        self.cloud = GoveeCloudClient(async_get_clientsession(hass))
        self._listeners: list[Callable[[], None]] = []
        self._device_listeners: list[Callable[[], None]] = []
        self._anim_task: asyncio.Task[None] | None = None
        self._keepalive_task: asyncio.Task[None] | None = None
        self.playback: dict[str, Any] | None = None

    def register_listener(self, cb: Callable[[], None]) -> Callable[[], None]:
        """Subscribe an entity callback for state updates."""
        self._listeners.append(cb)
        return lambda: self._listeners.remove(cb) if cb in self._listeners else None

    def register_device_listener(self, cb: Callable[[], None]) -> Callable[[], None]:
        """Subscribe a platform callback to dynamically add new Home Assistant entities."""
        self._device_listeners.append(cb)
        return lambda: self._device_listeners.remove(cb) if cb in self._device_listeners else None

    def _notify_listeners(self) -> None:
        for cb in list(self._listeners):
            try:
                cb()
            except Exception:
                pass

    def _notify_device_listeners(self) -> None:
        for cb in list(self._device_listeners):
            try:
                cb()
            except Exception:
                pass

    def _on_udp_discovered(self, info: dict[str, Any]) -> None:
        ip = info["ip"]
        for dev in self.data["devices"]:
            if dev.get("ip") == ip:
                dev["online"] = True
                dev["last_seen"] = _now_iso()
                if info.get("sku"):
                    dev["sku"] = info["sku"]
                self._notify_listeners()
                return

    async def async_setup(self) -> None:
        """Load persistent storage and configure Cloud API client (no blocking socket binds at boot)."""
        self.data = await self._store.async_load()
        api_key = str(self.data.get("cloud_api_key") or "").strip()
        if api_key:
            self.cloud.set_api_key(api_key)

    def _ensure_razer_keepalive(self) -> None:
        """Start optional Razer keepalive ONLY as a non-blocking background task when needed."""
        if self._keepalive_task is None or self._keepalive_task.done():
            self._keepalive_task = self.hass.async_create_background_task(
                self._razer_keepalive_loop(),
                "govee_studio_razer_keepalive",
            )

    async def _razer_keepalive_loop(self) -> None:
        """Refresh static Razer frames only for devices explicitly set to experimental razer mode."""
        try:
            while True:
                await asyncio.sleep(RAZER_KEEPALIVE_SECONDS)
                razer_devs = [
                    dev
                    for dev in list(self.data["devices"])
                    if dev.get("protocol_mode") == "razer"
                    and dev.get("lan_enabled")
                    and dev.get("power")
                    and is_valid_ipv4(str(dev.get("ip") or ""))
                ]
                if not razer_devs:
                    return
                animating = set((self.playback or {}).get("target_device_ids") or [])
                for dev in razer_devs:
                    if dev["id"] not in animating:
                        await self.lan.send_razer_keepalive(dev)
        except asyncio.CancelledError:
            pass

    async def async_shutdown(self) -> None:
        """Stop active animations, keepalive loop, and close UDP sockets."""
        if self._keepalive_task and not self._keepalive_task.done():
            self._keepalive_task.cancel()
            try:
                await self._keepalive_task
            except asyncio.CancelledError:
                pass
        self._keepalive_task = None
        await self.async_stop_animation()
        self.lan.stop()

    async def async_save(self) -> None:
        """Persist current store snapshot."""
        await self._store.async_save(self.data)

    def get_cloud_status(self) -> dict[str, Any]:
        """Return safe cloud status metadata (NEVER exposes the API key)."""
        status = self.cloud.get_status()
        return {
            **status,
            "last_sync": self.data.get("cloud_last_sync"),
            "device_count": sum(1 for d in self.data["devices"] if d.get("cloud_device_id")),
            "scene_count": sum(len(d.get("cloud_scenes") or []) for d in self.data["devices"]),
        }

    def get_device(self, device_id: str) -> dict[str, Any] | None:
        return next((d for d in self.data["devices"] if d["id"] == device_id), None)

    def get_device_scenes(self, device_id: str) -> list[dict[str, Any]]:
        dev = self.get_device(device_id)
        if not dev:
            return []
        return list(dev.get("cloud_scenes") or [])

    def get_effect_list(self, device_id: str | None = None) -> list[str]:
        effects = [p["name"] for p in self.data["presets"]]
        if device_id:
            scenes = self.get_device_scenes(device_id)
            effects.extend(format_scene_label(s) for s in scenes)
        effects.extend(f"Anim: {a['name']}" for a in self.data["animations"])
        return effects

    def _should_use_cloud(self, dev: dict[str, Any]) -> bool:
        return (
            self.cloud.has_api_key()
            and bool(dev.get("cloud_device_id"))
            and dev.get("protocol_mode") in ("cloud", "hybrid")
        )

    async def async_set_cloud_api_key(self, api_key: str) -> dict[str, Any]:
        """Validate a Govee Platform API key against /user/devices, save it server-side, and sync."""
        cleaned = (api_key or "").strip()
        if not cleaned or len(cleaned) > 256:
            raise GoveeCloudError("Please enter a valid Govee API key.")
        prev_key = str(self.data.get("cloud_api_key") or "").strip()
        self.cloud.set_api_key(cleaned)
        try:
            sync_result = await self.async_sync_cloud(persist_api_key=cleaned)
        except Exception:
            self.cloud.set_api_key(prev_key)
            raise
        return sync_result

    async def async_clear_cloud_api_key(self) -> None:
        """Remove stored Govee Platform API key and fall back local fixtures to standard LAN."""
        self.data["cloud_api_key"] = ""
        self.data["cloud_last_sync"] = None
        self.cloud.set_api_key("")
        self.cloud.last_error = None
        self.cloud.last_status_code = None
        for dev in self.data["devices"]:
            if dev.get("protocol_mode") in ("cloud", "hybrid"):
                if dev.get("lan_enabled") and is_valid_ipv4(str(dev.get("ip") or "")):
                    dev["protocol_mode"] = "standard"
        await self.async_save()
        self._notify_listeners()

    async def async_sync_cloud(self, persist_api_key: str | None = None) -> dict[str, Any]:
        """Fetch official devices, capabilities (13 ring segments), scenes, DIY scenes, and snapshots."""
        cloud_devices = await self.cloud.async_get_devices()
        added = 0
        updated = 0
        scenes_total = 0

        for item in cloud_devices:
            sku = item["sku"]
            cid = item["device"]
            cname = item["deviceName"]
            caps = item.get("capabilities") or {}
            mac_norm = _norm_mac(cid)

            scenes = await self.cloud.async_get_scenes(sku, cid)
            diy_scenes = await self.cloud.async_get_diy_scenes(sku, cid)
            raw_scenes = list(caps.get("snapshots") or []) + scenes + diy_scenes
            deduped: list[dict[str, Any]] = []
            seen_keys: set[tuple[str, str]] = set()
            for sc in raw_scenes:
                k = (str(sc.get("kind") or "scene"), str(sc.get("name") or ""))
                if not k[1] or k in seen_keys:
                    continue
                seen_keys.add(k)
                deduped.append(sc)
            scenes_total += len(deduped)

            has_segments = bool(
                caps.get("has_segmented_rgb")
                or caps.get("has_segmented_brightness")
                or "H60A1" in sku
            )
            seg_min = int(caps.get("segment_min", 0)) if has_segments else 0
            seg_max = int(caps.get("segment_max", 12 if "H60A1" in sku else 0)) if has_segments else 0
            seg_count = max(1, int(caps.get("segment_count", seg_max - seg_min + 1))) if has_segments else 1
            is_h60a1 = "H60A1" in sku or (has_segments and seg_count == 13)
            min_kelvin = int(caps.get("min_kelvin", 2200))
            max_kelvin = int(caps.get("max_kelvin", 6500))

            existing = next(
                (
                    d
                    for d in self.data["devices"]
                    if d.get("cloud_device_id") == cid
                    or (mac_norm and _norm_mac(d.get("mac")) == mac_norm)
                ),
                None,
            )
            if existing is None:
                existing = next(
                    (
                        d
                        for d in self.data["devices"]
                        if not d.get("cloud_device_id")
                        and str(d.get("sku") or "").upper() == sku
                        and str(d.get("name") or "").strip().lower() == cname.strip().lower()
                    ),
                    None,
                )

            if existing:
                was_unlinked = not existing.get("cloud_device_id")
                existing["cloud_device_id"] = cid
                if not existing.get("mac"):
                    existing["mac"] = cid
                existing["sku"] = sku
                if was_unlinked or str(existing.get("name") or "").startswith(("Govee (", f"{sku} (")):
                    existing["name"] = cname
                existing["segment_count"] = seg_count
                existing["segment_min"] = seg_min
                existing["segment_max"] = seg_max
                existing["segments"] = _resize_colors(
                    existing.get("segments") or [], seg_count, existing.get("main_color", "#FFB86C")
                )
                existing["min_kelvin"] = min_kelvin
                existing["max_kelvin"] = max_kelvin
                existing["capabilities"] = caps
                existing["cloud_scenes"] = deduped
                if existing.get("layout_type") != "ceiling_ring_main" and is_h60a1:
                    existing["layout_type"] = "ceiling_ring_main"
                if was_unlinked or existing.get("protocol_mode") in ("standard", "ptReal", "razer", "hybrid", None):
                    existing["protocol_mode"] = "cloud"
                existing["online"] = True
                existing["last_seen"] = _now_iso()
                updated += 1
            else:
                layout_type = "ceiling_ring_main" if is_h60a1 else ("strip" if has_segments else "bulb")
                self.data["devices"].append(
                    {
                        "id": f"govee_{uuid.uuid4().hex[:6]}",
                        "name": cname,
                        "mac": cid,
                        "cloud_device_id": cid,
                        "sku": sku,
                        "room": "",
                        "ip": "",
                        "port": COMMAND_PORT,
                        "layout_type": layout_type,
                        "segment_count": seg_count,
                        "segment_min": seg_min,
                        "segment_max": seg_max,
                        "min_kelvin": min_kelvin,
                        "max_kelvin": max_kelvin,
                        "capabilities": caps,
                        "cloud_scenes": deduped,
                        "lan_enabled": False,
                        "protocol_mode": "cloud",
                        "main_zone_position": "last",
                        "razer_gradient": False,
                        "power": True,
                        "ring_power": True,
                        "main_power": True,
                        "brightness": 100,
                        "ring_brightness": 100,
                        "main_brightness": 80,
                        "segments": ["#FFB86C"] * seg_count,
                        "main_color": "#FFB86C",
                        "color_temp_kelvin": None,
                        "active_preset_id": None,
                        "active_animation_id": None,
                        "active_cloud_scene": None,
                        "online": True,
                        "last_seen": _now_iso(),
                    }
                )
                added += 1

        if persist_api_key is not None:
            self.data["cloud_api_key"] = persist_api_key
        self.data["cloud_last_sync"] = _now_iso()
        await self.async_save()
        if added or updated:
            self._notify_device_listeners()
        self._notify_listeners()
        return {
            "added": added,
            "updated": updated,
            "scenes_total": scenes_total,
            "cloud": self.get_cloud_status(),
            "devices": self.data["devices"],
        }

    async def _apply_cloud_state(
        self,
        dev: dict[str, Any],
        changed_keys: set[str],
        *,
        is_hybrid: bool,
        force_all: bool = False,
        prev_segments: list[str] | None = None,
        was_in_scene: bool = False,
    ) -> bool:
        """Send hardware-verified official API commands for H60A1 and other Govee fixtures.

        Hardware-verified H60A1 behavior:
          - Segments 0..12 are the 13 outer ring segments (`segmentedColorRgb` / `segmentedBrightness`).
          - Setting `segmentedColorRgb` / `segmentedBrightness` ONLY affects the outer ring and leaves
            the main panel untouched.
          - Setting `colorRgb` sets the main panel (`0x000000` turns main OFF while ring stays lit);
            re-applying `segmentedColorRgb` + `segmentedBrightness` right after keeps the ring intact.
          - Setting `colorTemperatureK` enters Illuminate white mode for the fixture.
        """
        sku = str(dev["sku"])
        cid = str(dev["cloud_device_id"])
        caps = dev.get("capabilities") or {}
        seg_min = int(dev.get("segment_min", 0))
        seg_count = max(1, int(dev.get("segment_count", 13)))
        seg_max = int(dev.get("segment_max", seg_min + seg_count - 1))
        all_segs = list(range(seg_min, seg_max + 1))
        has_seg_rgb = bool(caps.get("has_segmented_rgb", dev.get("layout_type") == "ceiling_ring_main"))
        has_seg_bri = bool(caps.get("has_segmented_brightness", dev.get("layout_type") == "ceiling_ring_main"))
        is_dual = dev.get("layout_type") == "ceiling_ring_main" and (has_seg_rgb or has_seg_bri)

        def _effective_main_hex() -> str:
            if not dev.get("main_power", True):
                return "#000000"
            mb = max(0, min(100, int(dev.get("main_brightness", 80))))
            if mb == 0:
                return "#000000"
            r, g, b = hex_to_rgb(str(dev.get("main_color", "#FFB86C")))
            scale = mb / 100.0
            return _rgb_to_hex(r * scale, g * scale, b * scale)

        whole_keys = {"power", "brightness", "color_temp_kelvin"}
        main_keys = {"main_color", "main_power", "main_brightness"}
        ring_keys = {"segments", "ring_power", "ring_brightness"}
        has_whole_change = force_all or bool(changed_keys & whole_keys)
        has_main_change = force_all or bool(changed_keys & main_keys)
        has_ring_change = force_all or bool(changed_keys & ring_keys)

        # Turning fixture completely off (or master brightness dragged to 0)
        if ("power" in changed_keys and not dev.get("power")) or (
            "brightness" in changed_keys and int(dev.get("brightness", 100)) <= 0
        ):
            dev["power"] = False
            if not is_hybrid or not (dev.get("lan_enabled") and is_valid_ipv4(str(dev.get("ip") or ""))):
                await self.cloud.async_set_power(sku, cid, False)
                return True
            return False

        # Turning fixture on (only send powerSwitch=1 if power actually changed or forced)
        if ("power" in changed_keys and dev.get("power")) or force_all:
            if not is_hybrid:
                await self.cloud.async_set_power(sku, cid, True)

        # Master brightness
        if ("brightness" in changed_keys or force_all) and dev.get("power", True):
            if not is_hybrid:
                val = int(dev.get("brightness", 100))
                if val > 0:
                    await self.cloud.async_set_brightness(sku, cid, max(1, min(100, val)))

        # Color temperature (native hardware Illuminate white mode 2200K-6500K)
        if "color_temp_kelvin" in changed_keys and dev.get("color_temp_kelvin"):
            if not is_hybrid:
                await self.cloud.async_set_color_temp(sku, cid, int(dev["color_temp_kelvin"]))
                return True
            return False

        # Main Panel change MUST go BEFORE outer ring segments so the ring stays independent!
        sent_main_rgb = False
        if has_main_change:
            main_hex = _effective_main_hex() if is_dual else str(dev.get("main_color", "#FFB86C"))
            await self.cloud.async_set_color_rgb(sku, cid, main_hex)
            sent_main_rgb = True

        # Outer Ring controls (`0..12`): run when ring changed OR right after main_color changed on H60A1
        need_ring_apply = has_ring_change or (is_dual and sent_main_rgb)
        if need_ring_apply and (has_seg_rgb or has_seg_bri):
            ring_on = bool(dev.get("ring_power", True))
            rb = int(dev.get("ring_brightness", 100)) if ring_on else 0
            if not ring_on or rb <= 0:
                if has_seg_bri:
                    await self.cloud.async_set_segment_brightness(sku, cid, all_segs, 0)
                elif has_seg_rgb:
                    await self.cloud.async_set_segment_colors(
                        sku, cid, ["#000000"] * len(all_segs), seg_min, seg_max
                    )
            else:
                if has_seg_rgb and (
                    "segments" in changed_keys
                    or "ring_power" in changed_keys
                    or sent_main_rgb
                    or force_all
                ):
                    cur_segs = list(dev.get("segments") or [])
                    only_indices: list[int] | None = None
                    # Diff-only when user tweaked specific ring segments without rewriting main/scene
                    if (
                        prev_segments is not None
                        and not sent_main_rgb
                        and not force_all
                        and not was_in_scene
                        and "ring_power" not in changed_keys
                        and len(prev_segments) == len(cur_segs)
                    ):
                        diffs = [
                            i
                            for i, (old_c, new_c) in enumerate(zip(prev_segments, cur_segs))
                            if str(old_c).upper() != str(new_c).upper()
                        ]
                        if diffs:
                            only_indices = diffs
                    await self.cloud.async_set_segment_colors(
                        sku,
                        cid,
                        cur_segs,
                        seg_min,
                        seg_max,
                        only_indices=only_indices,
                    )
                if has_seg_bri and (
                    "ring_brightness" in changed_keys
                    or "ring_power" in changed_keys
                    or sent_main_rgb
                    or force_all
                ):
                    await self.cloud.async_set_segment_brightness(sku, cid, all_segs, rb)

        if is_hybrid:
            return not has_whole_change
        return True

    async def async_apply_cloud_scene(self, device_id: str, scene_name: str) -> dict[str, Any]:
        """Activate a synced Govee dynamic scene, DIY scene, or snapshot on one device."""
        dev = self.get_device(device_id)
        if not dev:
            raise KeyError("Device not found")
        if not self.cloud.has_api_key() or not dev.get("cloud_device_id"):
            raise GoveeCloudError("Connect your Govee Platform API key first to trigger Govee app scenes.")

        target = str(scene_name or "").strip()
        for prefix in SCENE_PREFIXES.values():
            if target.startswith(prefix):
                target = target[len(prefix):].strip()
                break

        scenes = list(dev.get("cloud_scenes") or [])
        scene = next(
            (s for s in scenes if str(s.get("name") or "").strip().lower() == target.lower()),
            None,
        )
        if not scene:
            raise KeyError(f"Scene '{target}' not found for this device")

        await self.async_stop_animation()
        await self.cloud.async_apply_scene(str(dev["sku"]), str(dev["cloud_device_id"]), scene)
        dev["power"] = True
        dev["active_cloud_scene"] = scene["name"]
        dev["active_preset_id"] = None
        dev["active_animation_id"] = None
        await self.async_save()
        self._notify_listeners()
        return {"applied": True, "scene": scene, "device": dev, "cloud": self.get_cloud_status()}

    def _resolve_ha_friendly_name(self, mac: str, sku: str, ip: str) -> str:
        """Pull the user's real device name from Home Assistant's device registry if available."""
        try:
            from homeassistant.helpers import device_registry as dr

            reg = dr.async_get(self.hass)
            mac_clean = _norm_mac(mac)
            for entry in reg.devices.values():
                if any(id_tuple[0] == "govee_studio" for id_tuple in entry.identifiers):
                    continue
                haystack = " ".join(
                    str(v).upper().replace(":", "")
                    for t in entry.identifiers
                    for v in t
                ) + " " + " ".join(
                    str(v).upper().replace(":", "")
                    for t in entry.connections
                    for v in t
                )
                if mac_clean and mac_clean in haystack:
                    return entry.name_by_user or entry.name or f"{sku} ({ip.split('.')[-1]})"
        except Exception:
            pass
        return f"{sku} ({ip.split('.')[-1]})"

    async def async_scan_lan(self) -> dict[str, Any]:
        """Scan local LAN via UDP multicast/broadcast and add/update fixtures."""
        discovered = await self.lan.scan(timeout=2.4)
        added = 0
        updated = 0
        for item in discovered:
            mac = str(item.get("device") or "")
            mac_clean = _norm_mac(mac)
            ip = str(item["ip"])
            sku = str(item.get("sku") or "GOVEE").upper()
            friendly = self._resolve_ha_friendly_name(mac, sku, ip)

            existing = next(
                (
                    d
                    for d in self.data["devices"]
                    if (mac_clean and _norm_mac(d.get("mac")) == mac_clean)
                    or (d.get("ip") and d.get("ip") == ip)
                ),
                None,
            )
            if existing:
                existing["ip"] = ip
                existing["sku"] = sku
                if mac:
                    existing["mac"] = mac
                existing["lan_enabled"] = True
                if existing.get("protocol_mode") == "cloud" and existing.get("cloud_device_id"):
                    existing["protocol_mode"] = "hybrid"
                existing["online"] = True
                existing["last_seen"] = _now_iso()
                updated += 1
                continue

            is_h60a1 = "H60A1" in sku
            seg_count = 13 if is_h60a1 else 10
            self.data["devices"].append(
                {
                    "id": f"govee_{uuid.uuid4().hex[:6]}",
                    "name": friendly,
                    "mac": mac,
                    "cloud_device_id": "",
                    "sku": sku,
                    "room": "",
                    "ip": ip,
                    "port": COMMAND_PORT,
                    "layout_type": "ceiling_ring_main" if is_h60a1 else "strip",
                    "segment_count": seg_count,
                    "segment_min": 0,
                    "segment_max": max(0, seg_count - 1),
                    "min_kelvin": 2200,
                    "max_kelvin": 6500,
                    "capabilities": {},
                    "cloud_scenes": [],
                    "lan_enabled": True,
                    "protocol_mode": "standard",
                    "main_zone_position": "last",
                    "razer_gradient": False,
                    "power": True,
                    "ring_power": True,
                    "main_power": True,
                    "brightness": 80,
                    "ring_brightness": 80,
                    "main_brightness": 80,
                    "segments": ["#FFB86C"] * seg_count,
                    "main_color": "#FFB86C",
                    "color_temp_kelvin": None,
                    "active_preset_id": None,
                    "active_animation_id": None,
                    "active_cloud_scene": None,
                    "online": True,
                    "last_seen": _now_iso(),
                }
            )
            added += 1

        if added or updated:
            await self.async_save()
            if added:
                self._notify_device_listeners()
            self._notify_listeners()
        return {
            "discovered": discovered,
            "added": added,
            "updated": updated,
            "lan_status": self.lan.get_status(),
        }

    async def async_test_device(self, device_id: str) -> dict[str, Any]:
        """Send an immediate test flash via Official Cloud API or local LAN."""
        dev = self.get_device(device_id)
        if not dev:
            raise KeyError("Device not found")
        if self._should_use_cloud(dev):
            sku = str(dev["sku"])
            cid = str(dev["cloud_device_id"])
            await self.cloud.async_set_power(sku, cid, True)
            if (dev.get("capabilities") or {}).get("has_segmented_rgb") or dev.get("layout_type") == "ceiling_ring_main":
                seg_min = int(dev.get("segment_min", 0))
                seg_count = int(dev.get("segment_count", 13))
                seg_max = int(dev.get("segment_max", seg_min + seg_count - 1))
                await self.cloud.async_set_color_rgb(sku, cid, "#000000")
                await self.cloud.async_set_segment_colors(
                    sku,
                    cid,
                    ["#FF0080" if i % 2 == 0 else "#00D2FF" for i in range(seg_count)],
                    seg_min,
                    seg_max,
                )
                await self.cloud.async_set_segment_brightness(
                    sku, cid, list(range(seg_min, seg_max + 1)), 100
                )
            else:
                await self.cloud.async_set_color_rgb(sku, cid, "#00D2FF")
            return {"ok": True, "mode": "cloud", "cloud": self.get_cloud_status()}

        ip = str(dev.get("ip") or "")
        if not is_valid_ipv4(ip):
            raise ValueError("This device has no local IPv4 address set.")
        res = await self.lan.test_device(
            ip,
            int(dev.get("port", COMMAND_PORT)),
            protocol_mode=str(dev.get("protocol_mode", "standard")),
            main_zone_position=str(dev.get("main_zone_position", "last")),
            segment_count=int(dev.get("segment_count", 13)),
        )
        return {**res, "lan_status": self.lan.get_status()}

    async def async_add_device(self, payload: dict[str, Any]) -> dict[str, Any]:
        ip = str(payload.get("ip", "")).strip()
        if not is_valid_ipv4(ip):
            raise ValueError("Please provide a valid IPv4 address.")
        layout = payload.get("layout_type", "ceiling_ring_main")
        seg_count = (
            1
            if layout == "bulb"
            else max(1, min(40, int(payload.get("segment_count", 13 if layout == "ceiling_ring_main" else 10))))
        )
        main_color = str(payload.get("main_color", "#FFB86C"))
        default_proto = "standard"
        dev = {
            "id": payload.get("id") or f"govee_{uuid.uuid4().hex[:6]}",
            "name": str(payload.get("name") or f"Govee ({ip.split('.')[-1]})").strip(),
            "mac": str(payload.get("mac") or ""),
            "cloud_device_id": str(payload.get("cloud_device_id") or ""),
            "sku": str(payload.get("sku") or ("H60A1" if layout == "ceiling_ring_main" else "H61A1")).upper(),
            "room": str(payload.get("room") or "").strip(),
            "ip": ip,
            "port": int(payload.get("port") or COMMAND_PORT),
            "layout_type": layout,
            "segment_count": seg_count,
            "segment_min": 0,
            "segment_max": max(0, seg_count - 1),
            "min_kelvin": 2200,
            "max_kelvin": 6500,
            "capabilities": {},
            "cloud_scenes": [],
            "lan_enabled": bool(payload.get("lan_enabled", True)),
            "protocol_mode": payload.get("protocol_mode") or default_proto,
            "main_zone_position": payload.get("main_zone_position") or "last",
            "razer_gradient": bool(payload.get("razer_gradient", False)),
            "power": True,
            "ring_power": True,
            "main_power": True,
            "brightness": 100,
            "ring_brightness": 100,
            "main_brightness": 80,
            "segments": [main_color] * seg_count,
            "main_color": main_color,
            "color_temp_kelvin": None,
            "active_preset_id": None,
            "active_animation_id": None,
            "active_cloud_scene": None,
            "online": True,
            "last_seen": _now_iso(),
        }
        self.data["devices"].append(dev)
        await self.async_save()
        self._notify_device_listeners()
        self._notify_listeners()
        return dev

    async def async_delete_device(self, device_id: str) -> bool:
        """Delete a device from storage and remove its Home Assistant device registry entry."""
        before = len(self.data["devices"])
        self.data["devices"] = [d for d in self.data["devices"] if d["id"] != device_id]
        if len(self.data["devices"]) == before:
            return False
        await self.async_save()
        try:
            from homeassistant.helpers import device_registry as dr

            reg = dr.async_get(self.hass)
            entry = reg.async_get_device(identifiers={("govee_studio", device_id)})
            if entry:
                reg.async_remove_device(entry.id)
        except Exception:
            pass
        self._notify_listeners()
        return True

    async def async_update_device_state(
        self, device_id: str, patch: dict[str, Any]
    ) -> dict[str, Any]:
        dev = self.get_device(device_id)
        if not dev:
            raise KeyError("Device not found")

        changed_keys: set[str] = set()
        prev_segments = list(dev.get("segments") or [])
        was_in_scene = bool(dev.get("active_cloud_scene") or dev.get("color_temp_kelvin"))

        for key in (
            "power",
            "ring_power",
            "main_power",
            "brightness",
            "ring_brightness",
            "main_brightness",
            "main_color",
        ):
            if key in patch:
                if dev.get(key) != patch[key] or (was_in_scene and key in ("main_color", "ring_power", "main_power")):
                    changed_keys.add(key)
                dev[key] = patch[key]
        if "color_temp_kelvin" in patch:
            dev["color_temp_kelvin"] = int(patch["color_temp_kelvin"]) if patch["color_temp_kelvin"] else None
            changed_keys.add("color_temp_kelvin")
        if "segments" in patch and isinstance(patch["segments"], list):
            new_segs = _resize_colors(patch["segments"], int(dev["segment_count"]), dev["main_color"])
            if new_segs != prev_segments or was_in_scene:
                changed_keys.add("segments")
            dev["segments"] = new_segs
            if "color_temp_kelvin" not in patch:
                dev["color_temp_kelvin"] = None
        if "main_color" in patch and "color_temp_kelvin" not in patch:
            dev["color_temp_kelvin"] = None

        for meta_key in (
            "name",
            "room",
            "sku",
            "ip",
            "port",
            "layout_type",
            "protocol_mode",
            "lan_enabled",
            "segment_count",
            "main_zone_position",
            "razer_gradient",
        ):
            if meta_key in patch:
                if meta_key == "ip":
                    ip_val = str(patch["ip"] or "").strip()
                    if ip_val and not is_valid_ipv4(ip_val):
                        raise ValueError("Invalid IPv4 address")
                    dev["ip"] = ip_val
                    continue
                if meta_key in ("protocol_mode", "main_zone_position", "razer_gradient") and dev.get(meta_key) != patch[meta_key]:
                    changed_keys.add(meta_key)
                dev[meta_key] = patch[meta_key]
        if "segment_count" in patch:
            dev["segment_count"] = max(1, min(40, int(dev["segment_count"])))
            dev["segments"] = _resize_colors(dev["segments"], int(dev["segment_count"]), dev["main_color"])
        if any(k in patch for k in ("segments", "main_color", "color_temp_kelvin", "ring_power", "main_power")):
            dev["active_preset_id"] = None
            dev["active_cloud_scene"] = None

        control_keys = {
            "power",
            "ring_power",
            "main_power",
            "brightness",
            "ring_brightness",
            "main_brightness",
            "main_color",
            "segments",
            "color_temp_kelvin",
            "protocol_mode",
            "main_zone_position",
            "razer_gradient",
        }
        # Never fire redundant powerSwitch=1 if device was already on and user only tweaked color/segments
        fallback_keys = (set(patch.keys()) & control_keys)
        if dev.get("power") and "power" not in changed_keys and len(fallback_keys) > 1:
            fallback_keys = fallback_keys - {"power"}
        active_changes = changed_keys or fallback_keys
        if set(patch.keys()) & control_keys:
            if self._should_use_cloud(dev):
                is_hybrid = dev.get("protocol_mode") == "hybrid" and bool(dev.get("lan_enabled")) and is_valid_ipv4(str(dev.get("ip") or ""))
                skip_lan = await self._apply_cloud_state(
                    dev,
                    active_changes,
                    is_hybrid=is_hybrid,
                    prev_segments=prev_segments,
                    was_in_scene=was_in_scene,
                )
                if is_hybrid and not skip_lan:
                    lan_keys = active_changes - {"segments", "ring_power", "ring_brightness"}
                    if lan_keys:
                        await self.lan.apply_device_state(
                            dev, changed_keys=lan_keys, prev_segments=prev_segments
                        )
            elif dev.get("lan_enabled") and is_valid_ipv4(str(dev.get("ip") or "")):
                await self.lan.apply_device_state(
                    dev, changed_keys=active_changes, prev_segments=prev_segments
                )
        await self.async_save()
        self._notify_listeners()
        return dev

    async def async_apply_preset(self, preset_id: str, device_ids: list[str] | None = None) -> int:
        preset = next(
            (p for p in self.data["presets"] if p["id"] == preset_id or p["name"] == preset_id),
            None,
        )
        if not preset:
            raise KeyError("Preset not found")
        await self.async_stop_animation()
        targets = device_ids or [d["id"] for d in self.data["devices"] if d.get("layout_type") == "ceiling_ring_main"]
        count = 0
        for dev in self.data["devices"]:
            if dev["id"] not in targets:
                continue
            was_on = bool(dev.get("power", False))
            dev["power"] = True
            dev["color_temp_kelvin"] = None
            dev["segments"] = _resize_colors(
                preset.get("ring_colors", []), int(dev["segment_count"]), preset.get("main_color", "#FFB86C")
            )
            dev["main_color"] = preset.get("main_color", "#FFB86C")
            dev["ring_brightness"] = int(preset.get("ring_brightness", 80))
            dev["main_brightness"] = int(preset.get("main_brightness", 80))
            dev["ring_power"] = bool(preset.get("ring_power", dev["ring_brightness"] > 0))
            dev["main_power"] = bool(preset.get("main_power", dev["main_brightness"] > 0))
            dev["brightness"] = max(dev["ring_brightness"], dev["main_brightness"], 1)
            dev["active_preset_id"] = preset["id"]
            dev["active_animation_id"] = None
            dev["active_cloud_scene"] = None
            if self._should_use_cloud(dev):
                preset_keys = {"segments", "ring_power", "ring_brightness", "main_color", "main_power", "main_brightness"}
                if not was_on:
                    preset_keys.add("power")
                await self._apply_cloud_state(
                    dev,
                    preset_keys,
                    is_hybrid=False,
                    force_all=False,
                    was_in_scene=True,
                )
            else:
                await self.lan.apply_device_state(dev, force_all=True)
            count += 1
        await self.async_save()
        self._notify_listeners()
        return count

    async def async_stop_animation(self) -> None:
        if self._anim_task and not self._anim_task.done():
            self._anim_task.cancel()
            try:
                await self._anim_task
            except asyncio.CancelledError:
                pass
        self._anim_task = None
        if self.playback:
            for dev in self.data["devices"]:
                if dev["id"] in self.playback.get("target_device_ids", []):
                    dev["active_animation_id"] = None
        self.playback = None
        self._notify_listeners()

    async def async_play_animation(self, animation_id: str, device_ids: list[str] | None = None) -> dict[str, Any]:
        anim = next(
            (a for a in self.data["animations"] if a["id"] == animation_id or a["name"] == animation_id),
            None,
        )
        if not anim:
            raise KeyError("Animation not found")
        await self.async_stop_animation()
        valid = [d_id for d_id in (device_ids or []) if self.get_device(d_id)]
        if not valid:
            valid = [d["id"] for d in self.data["devices"] if d.get("layout_type") == "ceiling_ring_main"] or [
                d["id"] for d in self.data["devices"][:1]
            ]

        uses_cloud = any(self._should_use_cloud(self.get_device(d_id) or {}) for d_id in valid)
        # On Cloud devices, use Govee's native 1-call hardware scene for Rainbow Spin so it never hits 429
        if uses_cloud and (anim["id"] == "anim_rainbow_spin" or "rainbow" in str(anim.get("name", "")).lower()):
            scene_activated = False
            for d_id in valid:
                dev = self.get_device(d_id)
                if dev and self._should_use_cloud(dev):
                    has_rainbow = any(
                        str(s.get("name") or "").strip().lower() == "rainbow"
                        for s in (dev.get("cloud_scenes") or [])
                    )
                    if has_rainbow:
                        await self.async_apply_cloud_scene(d_id, "Rainbow")
                        scene_activated = True
            if scene_activated:
                return {
                    "animation_id": anim["id"],
                    "animation_name": "Rainbow (Hardware Scene)",
                    "target_device_ids": valid,
                    "mode": "cloud_scene",
                }

        # Govee OpenAPI limits ~10 req/min per device — pace cloud timeline frames safely (~8s, 1-2 calls/frame)
        raw_fps = max(1, min(20, int(anim.get("fps") or self.default_fps)))
        interval = 8.0 if uses_cloud else (1.0 / raw_fps)
        fps = 1 if uses_cloud else raw_fps
        duration_ms = max(500, int(anim.get("duration_ms", 6000)))
        loop = bool(anim.get("loop", True))
        ring_only = bool(anim.get("ring_only", False))
        self.playback = {
            "animation_id": anim["id"],
            "animation_name": anim["name"],
            "target_device_ids": valid,
            "fps": fps,
            "duration_ms": duration_ms,
            "loop": loop,
            "ring_only": ring_only,
            "progress_ms": 0,
        }
        for d_id in valid:
            dev = self.get_device(d_id)
            if dev:
                dev["power"] = True
                dev["ring_power"] = True
                dev["active_animation_id"] = anim["id"]
                dev["active_cloud_scene"] = None

        async def _runner() -> None:
            start = time.monotonic()
            try:
                while self.playback:
                    elapsed_ms = (time.monotonic() - start) * 1000.0
                    if not loop and elapsed_ms >= duration_ms:
                        break
                    progress = (elapsed_ms % duration_ms) if loop else elapsed_ms
                    self.playback["progress_ms"] = int(progress)
                    for d_id in valid:
                        dev = self.get_device(d_id)
                        if not dev:
                            continue
                        frame = sample_animation(anim, progress, int(dev["segment_count"]))
                        dev["color_temp_kelvin"] = None
                        dev["segments"] = frame["ring_colors"]
                        changed = {"segments"}
                        if not ring_only:
                            dev["main_color"] = frame["main_color"]
                            dev["ring_brightness"] = frame["ring_brightness"]
                            dev["main_brightness"] = frame["main_brightness"]
                            dev["brightness"] = max(frame["ring_brightness"], frame["main_brightness"], 1)
                            changed |= {"main_color", "ring_brightness", "main_brightness", "brightness"}
                        if self._should_use_cloud(dev):
                            try:
                                # Keep cloud timeline frames to 1 single segment call per tick
                                sku = str(dev["sku"])
                                cid = str(dev["cloud_device_id"])
                                seg_min = int(dev.get("segment_min", 0))
                                seg_max = int(dev.get("segment_max", seg_min + int(dev.get("segment_count", 13)) - 1))
                                await self.cloud.async_set_segment_colors(
                                    sku,
                                    cid,
                                    list(dev.get("segments") or []),
                                    seg_min,
                                    seg_max,
                                    max_groups=1,
                                )
                            except GoveeCloudError:
                                return
                        else:
                            await self.lan.apply_device_state(
                                dev,
                                changed_keys=changed,
                                is_animation_frame=True,
                            )
                    self._notify_listeners()
                    await asyncio.sleep(interval)
            except asyncio.CancelledError:
                pass
            finally:
                for d_id in valid:
                    dev = self.get_device(d_id)
                    if dev:
                        dev["active_animation_id"] = None
                self.playback = None
                self._notify_listeners()

        self._anim_task = self.hass.async_create_background_task(
            _runner(),
            "govee_studio_animation",
        )
        return self.playback
