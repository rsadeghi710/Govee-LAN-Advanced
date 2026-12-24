"""Action buttons for scanning LAN devices and stopping active animations."""

from __future__ import annotations

from homeassistant.components.button import ButtonEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from .const import DOMAIN
from .coordinator import GoveeStudioCoordinator


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    coord: GoveeStudioCoordinator = hass.data[DOMAIN]["coordinator"]
    async_add_entities(
        [
            GoveeStudioScanButton(coord),
            GoveeStudioStopButton(coord),
        ]
    )


class GoveeStudioScanButton(ButtonEntity):
    _attr_name = "Govee Studio Scan LAN"
    _attr_unique_id = f"{DOMAIN}_scan_lan"
    _attr_icon = "mdi:radar"

    def __init__(self, coordinator: GoveeStudioCoordinator) -> None:
        self._coord = coordinator

    async def async_press(self) -> None:
        await self._coord.async_scan_lan()


class GoveeStudioStopButton(ButtonEntity):
    _attr_name = "Govee Studio Stop Animations"
    _attr_unique_id = f"{DOMAIN}_stop_animations"
    _attr_icon = "mdi:stop-circle-outline"

    def __init__(self, coordinator: GoveeStudioCoordinator) -> None:
        self._coord = coordinator

    async def async_press(self) -> None:
        await self._coord.async_stop_animation()
