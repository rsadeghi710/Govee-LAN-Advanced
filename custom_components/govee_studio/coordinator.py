"""Coordinator managing Govee Studio devices, presets, animations, and playback."""

from __future__ import annotations

import asyncio
import math
import time
import uuid
from datetime import datetime, timezone
from typing import Any, Callable

from homeassistant.core import HomeAssistant

from .const import COMMAND_PORT, DEFAULT_FPS, RAZER_KEEPALIVE_SECONDS
from .govee_lan import GoveeLanClient, hex_to_rgb, is_valid_ipv4
from .storage import GoveeStudioStore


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
    """Central runtime coordinator for devices, presets, animations, and LAN UDP."""

    def __init__(self, hass: HomeAssistant, default_fps: int = DEFAULT_FPS) -> None:
        self.hass = hass
        self.default_fps = max(1, min(20, int(default_fps)))
        self._store = GoveeStudioStore(hass)
        self.data: dict[str, Any] = {"devices": [], "presets": [], "animations": []}
        self.lan = GoveeLanClient(hass.loop, on_discovered=self._on_udp_discovered)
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
        """Load persistent storage, bind UDP discovery listener, and start Razer keepalive."""
        self.data = await self._store.async_load()
        await self.lan.start()
        if self._keepalive_task is None or self._keepalive_task.done():
            self._keepalive_task = self.hass.async_create_task(self._razer_keepalive_loop())

    async def _razer_keepalive_loop(self) -> None:
        """Refresh static Razer/DreamView frames every 20s so fixtures never exit dual-zone mode."""
        try:
            while True:
                await asyncio.sleep(RAZER_KEEPALIVE_SECONDS)
                animating = set((self.playback or {}).get("target_device_ids") or [])
                for dev in list(self.data["devices"]):
                    if dev["id"] in animating:
                        continue
                    if dev.get("protocol_mode") == "razer" and dev.get("lan_enabled") and dev.get("power"):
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

    def get_device(self, device_id: str) -> dict[str, Any] | None:
        return next((d for d in self.data["devices"] if d["id"] == device_id), None)

    def get_effect_list(self) -> list[str]:
        effects = [p["name"] for p in self.data["presets"]]
        effects.extend(f"Anim: {a['name']}" for a in self.data["animations"])
        return effects

    def _resolve_ha_friendly_name(self, mac: str, sku: str, ip: str) -> str:
        """Pull the user's real device name from Home Assistant's device registry if available."""
        try:
            from homeassistant.helpers import device_registry as dr

            reg = dr.async_get(self.hass)
            mac_clean = (mac or "").upper().replace(":", "")
            for entry in reg.devices.values():
                # Skip our own integration entries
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
        """Scan local LAN via UDP multicast/broadcast and add newly discovered fixtures."""
        discovered = await self.lan.scan(timeout=2.4)
        added = 0
        updated = 0
        for item in discovered:
            mac = str(item.get("device") or "")
            ip = str(item["ip"])
            sku = str(item.get("sku") or "GOVEE").upper()
            friendly = self._resolve_ha_friendly_name(mac, sku, ip)

            # Match by MAC first (handles DHCP IP changes), then by IP
            existing = next(
                (
                    d
                    for d in self.data["devices"]
                    if (mac and d.get("mac") == mac) or d.get("ip") == ip
                ),
                None,
            )
            if existing:
                existing["ip"] = ip
                existing["sku"] = sku
                if mac:
                    existing["mac"] = mac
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
                    "sku": sku,
                    "room": "",
                    "ip": ip,
                    "port": COMMAND_PORT,
                    "layout_type": "ceiling_ring_main" if is_h60a1 else "strip",
                    "segment_count": seg_count,
                    "lan_enabled": True,
                    "protocol_mode": "standard",
                    "power": True,
                    "brightness": 80,
                    "ring_brightness": 80,
                    "main_brightness": 80,
                    "segments": ["#FFB86C"] * seg_count,
                    "main_color": "#FFB86C",
                    "active_preset_id": None,
                    "active_animation_id": None,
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
        """Send an immediate LAN test matching the device's active mode."""
        dev = self.get_device(device_id)
        if not dev:
            raise KeyError("Device not found")
        res = await self.lan.test_device(
            str(dev["ip"]),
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
        seg_count = 1 if layout == "bulb" else max(1, min(40, int(payload.get("segment_count", 13 if layout == "ceiling_ring_main" else 10))))
        main_color = str(payload.get("main_color", "#FFB86C"))
        default_proto = "razer" if layout == "ceiling_ring_main" else "standard"
        dev = {
            "id": payload.get("id") or f"govee_{uuid.uuid4().hex[:6]}",
            "name": str(payload.get("name") or f"Govee ({ip.split('.')[-1]})").strip(),
            "mac": str(payload.get("mac") or ""),
            "sku": str(payload.get("sku") or ("H60A1" if layout == "ceiling_ring_main" else "H61A1")).upper(),
            "room": str(payload.get("room") or "").strip(),
            "ip": ip,
            "port": int(payload.get("port") or COMMAND_PORT),
            "layout_type": layout,
            "segment_count": seg_count,
            "lan_enabled": bool(payload.get("lan_enabled", True)),
            "protocol_mode": payload.get("protocol_mode") or default_proto,
            "main_zone_position": payload.get("main_zone_position") or "last",
            "razer_gradient": bool(payload.get("razer_gradient", True)),
            "power": True,
            "ring_power": True,
            "main_power": True,
            "brightness": 100,
            "ring_brightness": 100,
            "main_brightness": 80,
            "segments": [main_color] * seg_count,
            "main_color": main_color,
            "active_preset_id": None,
            "active_animation_id": None,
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
                if dev.get(key) != patch[key]:
                    changed_keys.add(key)
                dev[key] = patch[key]
        if "color_temp_kelvin" in patch:
            dev["color_temp_kelvin"] = int(patch["color_temp_kelvin"]) if patch["color_temp_kelvin"] else None
            changed_keys.add("color_temp_kelvin")
        if "segments" in patch and isinstance(patch["segments"], list):
            new_segs = _resize_colors(patch["segments"], int(dev["segment_count"]), dev["main_color"])
            if new_segs != prev_segments:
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
                if meta_key == "ip" and not is_valid_ipv4(str(patch["ip"])):
                    raise ValueError("Invalid IPv4 address")
                if meta_key in ("protocol_mode", "main_zone_position", "razer_gradient") and dev.get(meta_key) != patch[meta_key]:
                    changed_keys.add(meta_key)
                dev[meta_key] = patch[meta_key]
        if "segment_count" in patch:
            dev["segment_count"] = max(1, min(40, int(dev["segment_count"])))
            dev["segments"] = _resize_colors(dev["segments"], int(dev["segment_count"]), dev["main_color"])
        if any(k in patch for k in ("segments", "main_color", "color_temp_kelvin")):
            dev["active_preset_id"] = None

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
        if set(patch.keys()) & control_keys:
            await self.lan.apply_device_state(
                dev,
                changed_keys=changed_keys or (set(patch.keys()) & control_keys),
                prev_segments=prev_segments,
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
            dev["power"] = True
            dev["color_temp_kelvin"] = None
            dev["segments"] = _resize_colors(preset.get("ring_colors", []), int(dev["segment_count"]), preset.get("main_color", "#FFB86C"))
            dev["main_color"] = preset.get("main_color", "#FFB86C")
            dev["ring_brightness"] = int(preset.get("ring_brightness", 80))
            dev["main_brightness"] = int(preset.get("main_brightness", 80))
            dev["ring_power"] = bool(preset.get("ring_power", dev["ring_brightness"] > 0))
            dev["main_power"] = bool(preset.get("main_power", dev["main_brightness"] > 0))
            dev["brightness"] = max(dev["ring_brightness"], dev["main_brightness"], 1)
            dev["active_preset_id"] = preset["id"]
            dev["active_animation_id"] = None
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

        fps = max(1, min(20, int(anim.get("fps") or self.default_fps)))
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

        async def _runner() -> None:
            start = time.monotonic()
            interval = 1.0 / fps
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

        self._anim_task = self.hass.async_create_task(_runner())
        return self.playback
