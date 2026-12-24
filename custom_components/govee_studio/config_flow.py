"""Config flow and Options flow for adding/managing Govee Studio lights and Official API key in HA."""

from __future__ import annotations

from typing import Any

import voluptuous as vol
from homeassistant import config_entries
from homeassistant.core import callback
from homeassistant.helpers import selector

from .const import DEFAULT_FPS, DOMAIN, NAME
from .govee_cloud import GoveeCloudError


class GoveeStudioConfigFlow(config_entries.ConfigFlow, domain=DOMAIN):
    """Handle initial setup of Govee Studio."""

    VERSION = 1

    async def async_step_user(self, user_input: dict[str, Any] | None = None):
        """Initial setup, or quick Add Device flow when hub is already configured."""
        if DOMAIN in self.hass.data and "coordinator" in self.hass.data[DOMAIN]:
            return self.async_show_menu(
                step_id="manage",
                menu_options=["set_cloud_key", "add_device", "scan_lan"],
            )

        await self.async_set_unique_id(DOMAIN)
        self._abort_if_unique_id_configured()

        if user_input is not None:
            return self.async_create_entry(
                title=NAME,
                data={
                    "default_fps": int(user_input.get("default_fps", DEFAULT_FPS)),
                    "auto_scan": bool(user_input.get("auto_scan", True)),
                },
            )

        schema = vol.Schema(
            {
                vol.Optional("default_fps", default=DEFAULT_FPS): vol.All(
                    vol.Coerce(int), vol.Range(min=1, max=20)
                ),
                vol.Optional("auto_scan", default=True): bool,
            }
        )
        return self.async_show_form(step_id="user", data_schema=schema)

    async def async_step_set_cloud_key(self, user_input: dict[str, Any] | None = None):
        """Connect Official Govee Developer Platform API key and sync devices + scenes."""
        errors: dict[str, str] = {}
        if user_input is not None:
            coord = self.hass.data[DOMAIN]["coordinator"]
            try:
                await coord.async_set_cloud_api_key(str(user_input.get("api_key") or ""))
                return self.async_abort(reason="cloud_connected")
            except GoveeCloudError as err:
                if "401" in str(err) or "valid Govee API key" in str(err):
                    errors["api_key"] = "invalid_api_key"
                else:
                    errors["base"] = "cloud_error"

        schema = vol.Schema(
            {
                vol.Required("api_key"): selector.TextSelector(
                    selector.TextSelectorConfig(type=selector.TextSelectorType.PASSWORD)
                ),
            }
        )
        return self.async_show_form(step_id="set_cloud_key", data_schema=schema, errors=errors)

    async def async_step_add_device(self, user_input: dict[str, Any] | None = None):
        """Add a real Govee light right from HA's native Add Device flow."""
        errors: dict[str, str] = {}
        if user_input is not None:
            coord = self.hass.data[DOMAIN]["coordinator"]
            try:
                await coord.async_add_device(
                    {
                        "name": user_input["name"],
                        "ip": user_input["ip"],
                        "sku": user_input.get("sku", "H60A1"),
                        "layout_type": user_input.get("layout_type", "ceiling_ring_main"),
                        "segment_count": user_input.get("segment_count", 13),
                        "protocol_mode": user_input.get("protocol_mode", "standard"),
                        "lan_enabled": bool(user_input.get("lan_enabled", True)),
                    }
                )
                return self.async_abort(reason="device_added")
            except ValueError:
                errors["ip"] = "invalid_ip"

        schema = vol.Schema(
            {
                vol.Required("name", default="H60A1 Ceiling"): str,
                vol.Required("ip"): str,
                vol.Optional("sku", default="H60A1"): str,
                vol.Optional("layout_type", default="ceiling_ring_main"): vol.In(
                    {
                        "ceiling_ring_main": "H60A1 Ceiling (Ring + Main)",
                        "strip": "RGBIC Light Strip",
                        "bar": "RGBIC Light Bar",
                        "matrix": "Matrix / Curtain Grid",
                        "bulb": "Single-Zone Bulb",
                    }
                ),
                vol.Optional("segment_count", default=13): vol.All(
                    vol.Coerce(int), vol.Range(min=1, max=40)
                ),
                vol.Optional("protocol_mode", default="standard"): vol.In(
                    {
                        "standard": "Standard LAN (JSON — Power/Bright/Color)",
                        "ptReal": "ptReal (Experimental Local)",
                        "razer": "Razer Stream (Experimental Local)",
                    }
                ),
                vol.Optional("lan_enabled", default=True): bool,
            }
        )
        return self.async_show_form(step_id="add_device", data_schema=schema, errors=errors)

    async def async_step_scan_lan(self, user_input: dict[str, Any] | None = None):
        if user_input is not None:
            coord = self.hass.data[DOMAIN]["coordinator"]
            await coord.async_scan_lan()
            return self.async_abort(reason="scan_complete")
        return self.async_show_form(step_id="scan_lan", data_schema=vol.Schema({}))

    @staticmethod
    @callback
    def async_get_options_flow(config_entry: config_entries.ConfigEntry):
        return GoveeStudioOptionsFlow(config_entry)


class GoveeStudioOptionsFlow(config_entries.OptionsFlow):
    """Native HA UI to configure Govee API key, scan LAN, add/remove lights, or update settings."""

    def __init__(self, config_entry: config_entries.ConfigEntry) -> None:
        self._entry = config_entry

    def _coord(self):
        return self.hass.data[DOMAIN]["coordinator"]

    async def async_step_init(self, user_input: dict[str, Any] | None = None):
        return self.async_show_menu(
            step_id="init",
            menu_options=["set_cloud_key", "add_device", "scan_lan", "remove_device", "settings"],
        )

    async def async_step_set_cloud_key(self, user_input: dict[str, Any] | None = None):
        errors: dict[str, str] = {}
        if user_input is not None:
            try:
                await self._coord().async_set_cloud_api_key(str(user_input.get("api_key") or ""))
                return self.async_create_entry(title="", data=dict(self._entry.options))
            except GoveeCloudError as err:
                if "401" in str(err) or "valid Govee API key" in str(err):
                    errors["api_key"] = "invalid_api_key"
                else:
                    errors["base"] = "cloud_error"

        schema = vol.Schema(
            {
                vol.Required("api_key"): selector.TextSelector(
                    selector.TextSelectorConfig(type=selector.TextSelectorType.PASSWORD)
                ),
            }
        )
        return self.async_show_form(step_id="set_cloud_key", data_schema=schema, errors=errors)

    async def async_step_add_device(self, user_input: dict[str, Any] | None = None):
        errors: dict[str, str] = {}
        if user_input is not None:
            try:
                await self._coord().async_add_device(
                    {
                        "name": user_input["name"],
                        "ip": user_input["ip"],
                        "sku": user_input.get("sku", "H60A1"),
                        "layout_type": user_input.get("layout_type", "ceiling_ring_main"),
                        "segment_count": user_input.get("segment_count", 13),
                        "protocol_mode": user_input.get("protocol_mode", "standard"),
                        "lan_enabled": bool(user_input.get("lan_enabled", True)),
                    }
                )
                return self.async_create_entry(title="", data=dict(self._entry.options))
            except ValueError:
                errors["ip"] = "invalid_ip"

        schema = vol.Schema(
            {
                vol.Required("name", default="H60A1 Ceiling"): str,
                vol.Required("ip"): str,
                vol.Optional("sku", default="H60A1"): str,
                vol.Optional("layout_type", default="ceiling_ring_main"): vol.In(
                    {
                        "ceiling_ring_main": "H60A1 Ceiling (Ring + Main)",
                        "strip": "RGBIC Light Strip",
                        "bar": "RGBIC Light Bar",
                        "matrix": "Matrix / Curtain Grid",
                        "bulb": "Single-Zone Bulb",
                    }
                ),
                vol.Optional("segment_count", default=13): vol.All(
                    vol.Coerce(int), vol.Range(min=1, max=40)
                ),
                vol.Optional("protocol_mode", default="standard"): vol.In(
                    {
                        "standard": "Standard LAN (JSON — Power/Bright/Color)",
                        "ptReal": "ptReal (Experimental Local)",
                        "razer": "Razer Stream (Experimental Local)",
                    }
                ),
                vol.Optional("lan_enabled", default=True): bool,
            }
        )
        return self.async_show_form(step_id="add_device", data_schema=schema, errors=errors)

    async def async_step_scan_lan(self, user_input: dict[str, Any] | None = None):
        if user_input is not None:
            await self._coord().async_scan_lan()
            return self.async_create_entry(title="", data=dict(self._entry.options))
        return self.async_show_form(step_id="scan_lan", data_schema=vol.Schema({}))

    async def async_step_remove_device(self, user_input: dict[str, Any] | None = None):
        coord = self._coord()
        devices = coord.data["devices"]
        if not devices:
            return self.async_abort(reason="no_devices")
        if user_input is not None:
            await coord.async_delete_device(user_input["device_id"])
            return self.async_create_entry(title="", data=dict(self._entry.options))
        choices = {d["id"]: f"{d['name']} ({d.get('ip') or d.get('sku')})" for d in devices}
        return self.async_show_form(
            step_id="remove_device",
            data_schema=vol.Schema({vol.Required("device_id"): vol.In(choices)}),
        )

    async def async_step_settings(self, user_input: dict[str, Any] | None = None):
        if user_input is not None:
            coord = self._coord()
            coord.default_fps = int(user_input.get("default_fps", DEFAULT_FPS))
            return self.async_create_entry(title="", data=user_input)
        schema = vol.Schema(
            {
                vol.Optional(
                    "default_fps",
                    default=self._entry.options.get(
                        "default_fps", self._entry.data.get("default_fps", DEFAULT_FPS)
                    ),
                ): vol.All(vol.Coerce(int), vol.Range(min=1, max=20)),
                vol.Optional(
                    "auto_scan",
                    default=self._entry.options.get(
                        "auto_scan", self._entry.data.get("auto_scan", True)
                    ),
                ): bool,
            }
        )
        return self.async_show_form(step_id="settings", data_schema=schema)
