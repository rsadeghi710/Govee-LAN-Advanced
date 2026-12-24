"""Select entities for switching Govee Studio presets and animations per fixture."""

from __future__ import annotations

from homeassistant.components.select import SelectEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.device_registry import DeviceInfo
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from .const import DOMAIN
from .coordinator import GoveeStudioCoordinator


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    """Set up preset select entities and subscribe to dynamically added devices."""
    coord: GoveeStudioCoordinator = hass.data[DOMAIN]["coordinator"]
    known_ids: set[str] = set()

    def _add_new_selects() -> None:
        new_entities: list[GoveeStudioPresetSelect] = []
        for dev in coord.data["devices"]:
            dev_id = dev["id"]
            if dev_id not in known_ids:
                known_ids.add(dev_id)
                new_entities.append(GoveeStudioPresetSelect(coord, dev_id))
        if new_entities:
            async_add_entities(new_entities)

    _add_new_selects()
    entry.async_on_unload(coord.register_device_listener(_add_new_selects))


class GoveeStudioPresetSelect(SelectEntity):
    """Preset and animation dropdown selector grouped under each Govee device."""

    _attr_has_entity_name = True
    _attr_name = "Preset"
    _attr_icon = "mdi:palette-outline"

    def __init__(self, coordinator: GoveeStudioCoordinator, device_id: str) -> None:
        self._coord = coordinator
        self._device_id = device_id
        self._attr_unique_id = f"{DOMAIN}_preset_{device_id}"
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
        sku = str(dev.get("sku") or "Govee LAN")
        return DeviceInfo(
            identifiers={(DOMAIN, self._device_id)},
            name=str(dev.get("name") or sku),
            manufacturer="Govee",
            model=sku,
        )

    @property
    def options(self) -> list[str]:
        opts = self._coord.get_effect_list()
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
        preset_id = dev.get("active_preset_id")
        if preset_id:
            preset = next((p for p in self._coord.data["presets"] if p["id"] == preset_id), None)
            if preset:
                return preset["name"]
        return self.options[0] if self.options else None

    async def async_select_option(self, option: str) -> None:
        if option.startswith("Anim: "):
            await self._coord.async_play_animation(option[6:], [self._device_id])
        elif option != "None":
            await self._coord.async_apply_preset(option, [self._device_id])
