"""Config flow for the Govee Studio HACS integration."""

from __future__ import annotations

from typing import Any

import voluptuous as vol
from homeassistant import config_entries

from .const import DEFAULT_FPS, DOMAIN, NAME


class GoveeStudioConfigFlow(config_entries.ConfigFlow, domain=DOMAIN):
    """Handle a config flow for Govee Studio."""

    VERSION = 1

    async def async_step_user(self, user_input: dict[str, Any] | None = None):
        """Handle the initial setup step."""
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
