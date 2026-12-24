"""Action buttons grouped under the Govee Studio Hub device in Home Assistant."""

from __future__ import annotations

from homeassistant.components.button import ButtonEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers.device_registry import DeviceInfo
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from .const import DOMAIN
from .coordinator import GoveeStudioCoordinator

HUB_DEVICE_INFO = DeviceInfo(
    identifiers={(DOMAIN, "controller")},
    name="Govee Studio Controller",
    manufacturer="Govee Studio",
    model="Local LAN Controller",
)


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    """Register hub buttons grouped under Govee Studio Controller."""
    coord: GoveeStudioCoordinator = hass.data[DOMAIN]["coordinator"]
    async_add_entities(
        [
            GoveeStudioScanButton(coord),
            GoveeStudioStopButton(coord),
        ]
    )


class GoveeStudioScanButton(ButtonEntity):
    _attr_has_entity_name = True
    _attr_name = "Scan LAN"
    _attr_unique_id = f"{DOMAIN}_scan_lan"
    _attr_icon = "mdi:radar"
    _attr_device_info = HUB_DEVICE_INFO

    def __init__(self, coordinator: GoveeStudioCoordinator) -> None:
        self._coord = coordinator

    async def async_press(self) -> None:
        await self._coord.async_scan_lan()


class GoveeStudioStopButton(ButtonEntity):
    _attr_has_entity_name = True
    _attr_name = "Stop Animations"
    _attr_unique_id = f"{DOMAIN}_stop_animations"
    _attr_icon = "mdi:stop-circle-outline"
    _attr_device_info = HUB_DEVICE_INFO

    def __init__(self, coordinator: GoveeStudioCoordinator) -> None:
        self._coord = coordinator

    async def async_press(self) -> None:
        await self._coord.async_stop_animation()
