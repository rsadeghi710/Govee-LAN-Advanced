"""Light entities exposing every Govee Studio fixture plus separate Outer Ring & Main Panel lights."""

from __future__ import annotations

from typing import Any

from homeassistant.components.light import (
    ATTR_BRIGHTNESS,
    ATTR_COLOR_TEMP_KELVIN,
    ATTR_EFFECT,
    ATTR_RGB_COLOR,
    ColorMode,
    LightEntity,
    LightEntityFeature,
)
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.device_registry import DeviceInfo
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from .const import DOMAIN
from .coordinator import GoveeStudioCoordinator
from .govee_lan import hex_to_rgb


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    """Set up whole-fixture, Outer Ring, and Main Panel light entities dynamically."""
    coord: GoveeStudioCoordinator = hass.data[DOMAIN]["coordinator"]
    known_ids: set[str] = set()

    def _add_new_lights() -> None:
        new_entities: list[LightEntity] = []
        for dev in coord.data["devices"]:
            dev_id = dev["id"]
            if dev_id in known_ids:
                continue
            known_ids.add(dev_id)
            new_entities.append(GoveeStudioLightEntity(coord, dev_id))
            if dev.get("layout_type") == "ceiling_ring_main":
                new_entities.append(GoveeStudioRingLightEntity(coord, dev_id))
                new_entities.append(GoveeStudioMainLightEntity(coord, dev_id))
        if new_entities:
            async_add_entities(new_entities)

    _add_new_lights()
    entry.async_on_unload(coord.register_device_listener(_add_new_lights))


class _BaseGoveeEntity(LightEntity):
    _attr_has_entity_name = True

    def __init__(self, coordinator: GoveeStudioCoordinator, device_id: str) -> None:
        self._coord = coordinator
        self._device_id = device_id
        self._unsub = None

    async def async_added_to_hass(self) -> None:
        @callback
        def _handle_update() -> None:
            self.async_write_ha_state()

        self._unsub = self._coord.register_listener(_handle_update)

    async def async_will_remove_from_hass(self) -> None:
        if self._unsub:
            self._unsub()

    @property
    def _dev(self) -> dict[str, Any] | None:
        return self._coord.get_device(self._device_id)

    @property
    def available(self) -> bool:
        return self._dev is not None

    @property
    def device_info(self) -> DeviceInfo:
        dev = self._dev or {}
        sku = str(dev.get("sku") or "Govee LAN")
        ip = str(dev.get("ip") or "")
        return DeviceInfo(
            identifiers={(DOMAIN, self._device_id)},
            name=str(dev.get("name") or f"{sku} ({ip})"),
            manufacturer="Govee",
            model=sku,
            sw_version=str(dev.get("protocol_mode") or "standard"),
            configuration_url=None,
        )


class GoveeStudioLightEntity(_BaseGoveeEntity):
    """Represents the full Govee fixture managed by Govee Studio."""

    _attr_name = None
    _attr_supported_color_modes = {ColorMode.RGB, ColorMode.COLOR_TEMP}
    _attr_min_color_temp_kelvin = 2200
    _attr_max_color_temp_kelvin = 6500
    _attr_supported_features = LightEntityFeature.EFFECT

    def __init__(self, coordinator: GoveeStudioCoordinator, device_id: str) -> None:
        super().__init__(coordinator, device_id)
        self._attr_unique_id = f"{DOMAIN}_light_{device_id}"

    @property
    def color_mode(self) -> ColorMode:
        if self._dev and self._dev.get("color_temp_kelvin"):
            return ColorMode.COLOR_TEMP
        return ColorMode.RGB

    @property
    def color_temp_kelvin(self) -> int | None:
        if not self._dev:
            return None
        val = self._dev.get("color_temp_kelvin")
        return int(val) if val else None

    @property
    def is_on(self) -> bool:
        return bool(self._dev.get("power", False)) if self._dev else False

    @property
    def brightness(self) -> int:
        pct = int(self._dev.get("brightness", 0)) if self._dev else 0
        return round((pct / 100.0) * 255)

    @property
    def rgb_color(self) -> tuple[int, int, int]:
        hex_col = self._dev.get("main_color", "#FFB86C") if self._dev else "#FFB86C"
        return hex_to_rgb(hex_col)

    @property
    def effect_list(self) -> list[str]:
        return self._coord.get_effect_list(self._device_id)

    @property
    def effect(self) -> str | None:
        if not self._dev:
            return None
        anim_id = self._dev.get("active_animation_id")
        if anim_id:
            anim = next((a for a in self._coord.data["animations"] if a["id"] == anim_id), None)
            return f"Anim: {anim['name']}" if anim else None
        active_scene = self._dev.get("active_cloud_scene")
        if active_scene:
            sc = next(
                (s for s in (self._dev.get("cloud_scenes") or []) if s.get("name") == active_scene),
                None,
            )
            if sc:
                kind = str(sc.get("kind") or "scene")
                prefix = "DIY: " if kind == "diy" else ("Snapshot: " if kind == "snapshot" else "Scene: ")
                return f"{prefix}{sc['name']}"
        preset_id = self._dev.get("active_preset_id")
        if preset_id:
            preset = next((p for p in self._coord.data["presets"] if p["id"] == preset_id), None)
            return preset["name"] if preset else None
        return None

    async def async_turn_on(self, **kwargs: Any) -> None:
        if ATTR_EFFECT in kwargs:
            eff = str(kwargs[ATTR_EFFECT])
            if eff.startswith("Anim: "):
                await self._coord.async_play_animation(eff[6:], [self._device_id])
                return
            if eff.startswith(("Scene: ", "DIY: ", "Snapshot: ")):
                await self._coord.async_apply_cloud_scene(self._device_id, eff)
                return
            await self._coord.async_apply_preset(eff, [self._device_id])
            return

        patch: dict[str, Any] = {}
        was_on = bool(self._dev and self._dev.get("power", False))
        if not was_on or not kwargs:
            patch["power"] = True
        if ATTR_BRIGHTNESS in kwargs:
            pct = max(1, min(100, round((kwargs[ATTR_BRIGHTNESS] / 255.0) * 100)))
            patch["brightness"] = pct
        if ATTR_COLOR_TEMP_KELVIN in kwargs:
            patch["color_temp_kelvin"] = max(2200, min(6500, int(kwargs[ATTR_COLOR_TEMP_KELVIN])))
        elif ATTR_RGB_COLOR in kwargs:
            r, g, b = kwargs[ATTR_RGB_COLOR]
            hex_col = f"#{int(r):02X}{int(g):02X}{int(b):02X}"
            patch["main_color"] = hex_col
            patch["color_temp_kelvin"] = None
            if self._dev:
                patch["segments"] = [hex_col] * int(self._dev.get("segment_count", 13))
        if not patch:
            patch["power"] = True
        await self._coord.async_update_device_state(self._device_id, patch)

    async def async_turn_off(self, **kwargs: Any) -> None:
        await self._coord.async_stop_animation()
        await self._coord.async_update_device_state(self._device_id, {"power": False})


class GoveeStudioRingLightEntity(_BaseGoveeEntity):
    """Independent Outer Ring light entity for H60A1 (never alters the Main Panel)."""

    _attr_name = "Outer Ring"
    _attr_icon = "mdi:circle-outline"
    _attr_color_mode = ColorMode.RGB
    _attr_supported_color_modes = {ColorMode.RGB}
    _attr_supported_features = LightEntityFeature.EFFECT

    def __init__(self, coordinator: GoveeStudioCoordinator, device_id: str) -> None:
        super().__init__(coordinator, device_id)
        self._attr_unique_id = f"{DOMAIN}_ring_{device_id}"

    @property
    def is_on(self) -> bool:
        return bool(self._dev and self._dev.get("power", False) and self._dev.get("ring_power", True))

    @property
    def brightness(self) -> int:
        pct = int(self._dev.get("ring_brightness", 100)) if self._dev else 0
        return round((pct / 100.0) * 255)

    @property
    def rgb_color(self) -> tuple[int, int, int]:
        segs = (self._dev or {}).get("segments") or ["#FFB86C"]
        return hex_to_rgb(segs[0])

    @property
    def effect_list(self) -> list[str]:
        return [a["name"] for a in self._coord.data["animations"]]

    @property
    def effect(self) -> str | None:
        anim_id = self._dev.get("active_animation_id") if self._dev else None
        if not anim_id:
            return None
        anim = next((a for a in self._coord.data["animations"] if a["id"] == anim_id), None)
        return anim["name"] if anim else None

    async def async_turn_on(self, **kwargs: Any) -> None:
        if ATTR_EFFECT in kwargs:
            await self._coord.async_play_animation(str(kwargs[ATTR_EFFECT]), [self._device_id])
            return
        patch: dict[str, Any] = {"power": True, "ring_power": True}
        if ATTR_BRIGHTNESS in kwargs:
            patch["ring_brightness"] = max(1, min(100, round((kwargs[ATTR_BRIGHTNESS] / 255.0) * 100)))
        if ATTR_RGB_COLOR in kwargs:
            r, g, b = kwargs[ATTR_RGB_COLOR]
            hex_col = f"#{int(r):02X}{int(g):02X}{int(b):02X}"
            seg_count = int((self._dev or {}).get("segment_count", 13))
            patch["segments"] = [hex_col] * seg_count
        await self._coord.async_update_device_state(self._device_id, patch)

    async def async_turn_off(self, **kwargs: Any) -> None:
        await self._coord.async_stop_animation()
        await self._coord.async_update_device_state(self._device_id, {"ring_power": False})


class GoveeStudioMainLightEntity(_BaseGoveeEntity):
    """Independent Main Center Panel entity for H60A1 (never interrupts the spinning ring)."""

    _attr_name = "Main Panel"
    _attr_icon = "mdi:ceiling-light"
    _attr_color_mode = ColorMode.RGB
    _attr_supported_color_modes = {ColorMode.RGB}

    def __init__(self, coordinator: GoveeStudioCoordinator, device_id: str) -> None:
        super().__init__(coordinator, device_id)
        self._attr_unique_id = f"{DOMAIN}_main_{device_id}"

    @property
    def is_on(self) -> bool:
        return bool(self._dev and self._dev.get("power", False) and self._dev.get("main_power", True))

    @property
    def brightness(self) -> int:
        pct = int(self._dev.get("main_brightness", 80)) if self._dev else 0
        return round((pct / 100.0) * 255)

    @property
    def rgb_color(self) -> tuple[int, int, int]:
        hex_col = self._dev.get("main_color", "#FFB86C") if self._dev else "#FFB86C"
        return hex_to_rgb(hex_col)

    async def async_turn_on(self, **kwargs: Any) -> None:
        patch: dict[str, Any] = {"power": True, "main_power": True}
        if ATTR_BRIGHTNESS in kwargs:
            patch["main_brightness"] = max(1, min(100, round((kwargs[ATTR_BRIGHTNESS] / 255.0) * 100)))
        if ATTR_RGB_COLOR in kwargs:
            r, g, b = kwargs[ATTR_RGB_COLOR]
            patch["main_color"] = f"#{int(r):02X}{int(g):02X}{int(b):02X}"
        await self._coord.async_update_device_state(self._device_id, patch)

    async def async_turn_off(self, **kwargs: Any) -> None:
        await self._coord.async_update_device_state(self._device_id, {"main_power": False})
