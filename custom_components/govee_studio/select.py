"""Select entities for switching Govee Studio presets and animations per fixture."""

from __future__ import annotations

from homeassistant.components.select import SelectEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from .const import DOMAIN
from .coordinator import GoveeStudioCoordinator


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    coord: GoveeStudioCoordinator = hass.data[DOMAIN]["coordinator"]
    entities = [GoveeStudioPresetSelect(coord, dev["id"]) for dev in coord.data["devices"]]
    async_add_entities(entities)


class GoveeStudioPresetSelect(SelectEntity):
    """Preset and animation dropdown selector for one Govee fixture."""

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
    def name(self) -> str:
        dev = self._coord.get_device(self._device_id)
        return f"{dev['name']} Preset" if dev else f"{self._device_id} Preset"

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
