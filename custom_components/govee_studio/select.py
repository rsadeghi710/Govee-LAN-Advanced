"""Select entities for switching Govee Studio presets, animations, and Govee app scenes per fixture."""

from __future__ import annotations

from homeassistant.components.select import SelectEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.device_registry import DeviceInfo
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from .const import DOMAIN
from .coordinator import GoveeStudioCoordinator, format_scene_label


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    """Set up preset & Govee Scene select entities dynamically."""
    coord: GoveeStudioCoordinator = hass.data[DOMAIN]["coordinator"]
    known_preset_ids: set[str] = set()
    known_scene_ids: set[str] = set()

    def _add_new_selects() -> None:
        new_entities: list[SelectEntity] = []
        for dev in coord.data["devices"]:
            dev_id = dev["id"]
            if dev_id not in known_preset_ids:
                known_preset_ids.add(dev_id)
                new_entities.append(GoveeStudioPresetSelect(coord, dev_id))
            if dev.get("cloud_scenes") and dev_id not in known_scene_ids:
                known_scene_ids.add(dev_id)
                new_entities.append(GoveeStudioSceneSelect(coord, dev_id))
        if new_entities:
            async_add_entities(new_entities)

    _add_new_selects()
    entry.async_on_unload(coord.register_device_listener(_add_new_selects))


class _BaseGoveeSelect(SelectEntity):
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
    def available(self) -> bool:
        return self._coord.get_device(self._device_id) is not None

    @property
    def device_info(self) -> DeviceInfo:
        dev = self._coord.get_device(self._device_id) or {}
        sku = str(dev.get("sku") or "Govee")
        return DeviceInfo(
            identifiers={(DOMAIN, self._device_id)},
            name=str(dev.get("name") or sku),
            manufacturer="Govee",
            model=sku,
        )


class GoveeStudioPresetSelect(_BaseGoveeSelect):
    """Preset, synced Govee scene, and animation dropdown selector grouped under each device."""

    _attr_name = "Preset"
    _attr_icon = "mdi:palette-outline"

    def __init__(self, coordinator: GoveeStudioCoordinator, device_id: str) -> None:
        super().__init__(coordinator, device_id)
        self._attr_unique_id = f"{DOMAIN}_preset_{device_id}"

    @property
    def options(self) -> list[str]:
        opts = self._coord.get_effect_list(self._device_id)
        return opts if opts else ["None"]

    @property
    def current_option(self) -> str | None:
        dev = self._coord.get_device(self._device_id)
        if not dev:
            return None
        anim_id = dev.get("active_animation_id")
        if anim_id:
            anim = next((a for a in self._coord.data["animations"] if a["id"] == anim_id), None)
            if anim:
                return f"Anim: {anim['name']}"
        active_scene = dev.get("active_cloud_scene")
        if active_scene:
            sc = next(
                (s for s in (dev.get("cloud_scenes") or []) if s.get("name") == active_scene),
                None,
            )
            if sc:
                return format_scene_label(sc)
        preset_id = dev.get("active_preset_id")
        if preset_id:
            preset = next((p for p in self._coord.data["presets"] if p["id"] == preset_id), None)
            if preset:
                return preset["name"]
        return self.options[0] if self.options else None

    async def async_select_option(self, option: str) -> None:
        if option.startswith("Anim: "):
            await self._coord.async_play_animation(option[6:], [self._device_id])
        elif option.startswith(("Scene: ", "DIY: ", "Snapshot: ")):
            await self._coord.async_apply_cloud_scene(self._device_id, option)
        elif option != "None":
            await self._coord.async_apply_preset(option, [self._device_id])


class GoveeStudioSceneSelect(_BaseGoveeSelect):
    """Official Govee Home App dynamic scenes, DIY scenes, and snapshots selector."""

    _attr_name = "Govee Scene"
    _attr_icon = "mdi:sparkles"

    def __init__(self, coordinator: GoveeStudioCoordinator, device_id: str) -> None:
        super().__init__(coordinator, device_id)
        self._attr_unique_id = f"{DOMAIN}_scene_{device_id}"

    @property
    def options(self) -> list[str]:
        scenes = self._coord.get_device_scenes(self._device_id)
        opts = [format_scene_label(s) for s in scenes]
        return opts if opts else ["None"]

    @property
    def current_option(self) -> str | None:
        dev = self._coord.get_device(self._device_id)
        if not dev:
            return None
        active_scene = dev.get("active_cloud_scene")
        if active_scene:
            sc = next(
                (s for s in (dev.get("cloud_scenes") or []) if s.get("name") == active_scene),
                None,
            )
            if sc:
                return format_scene_label(sc)
        return self.options[0] if self.options else None

    async def async_select_option(self, option: str) -> None:
        if option and option != "None":
            await self._coord.async_apply_cloud_scene(self._device_id, option)
