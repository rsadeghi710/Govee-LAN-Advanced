"""The Govee Studio Home Assistant custom integration (HACS)."""

from __future__ import annotations

import logging
import os

from homeassistant.components import frontend, panel_custom
from homeassistant.components.http import StaticPathConfig
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, ServiceCall

from .api import async_register_views
from .const import (
    DEFAULT_FPS,
    DOMAIN,
    PANEL_ICON,
    PANEL_STATIC_URL,
    PANEL_TITLE,
    PANEL_URL_PATH,
    PLATFORMS,
)
from .coordinator import GoveeStudioCoordinator

_LOGGER = logging.getLogger(__name__)


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Set up Govee Studio from a config entry."""
    hass.data.setdefault(DOMAIN, {})
    default_fps = int(entry.data.get("default_fps", DEFAULT_FPS))
    coord = GoveeStudioCoordinator(hass, default_fps=default_fps)
    await coord.async_setup()
    hass.data[DOMAIN]["coordinator"] = coord

    # Register authenticated REST API endpoints
    async_register_views(hass)

    # Register built-in frontend sidebar panel (uses HA auth + dark/light theme natively)
    frontend_dir = os.path.join(os.path.dirname(__file__), "frontend")
    await hass.http.async_register_static_paths(
        [StaticPathConfig(PANEL_STATIC_URL, frontend_dir, cache_headers=False)]
    )
    try:
        frontend.async_remove_panel(hass, PANEL_URL_PATH)
    except Exception:
        pass
    await panel_custom.async_register_panel(
        hass,
        webcomponent_name="govee-studio-panel",
        frontend_url_path=PANEL_URL_PATH,
        sidebar_title=PANEL_TITLE,
        sidebar_icon=PANEL_ICON,
        module_url=f"{PANEL_STATIC_URL}/govee-studio-panel.js?v=2.0.2",
        require_admin=False,
    )

    # Register automation services
    async def _svc_apply_preset(call: ServiceCall) -> None:
        await coord.async_apply_preset(
            call.data["preset_id"], call.data.get("device_ids")
        )

    async def _svc_play_animation(call: ServiceCall) -> None:
        await coord.async_play_animation(
            call.data["animation_id"], call.data.get("device_ids")
        )

    async def _svc_stop_animation(_call: ServiceCall) -> None:
        await coord.async_stop_animation()

    async def _svc_set_segments(call: ServiceCall) -> None:
        patch = {"segments": call.data["segments"], "power": True}
        if "main_color" in call.data:
            patch["main_color"] = call.data["main_color"]
        await coord.async_update_device_state(call.data["device_id"], patch)

    async def _svc_scan_lan(_call: ServiceCall) -> None:
        await coord.async_scan_lan()

    hass.services.async_register(DOMAIN, "apply_preset", _svc_apply_preset)
    hass.services.async_register(DOMAIN, "play_animation", _svc_play_animation)
    hass.services.async_register(DOMAIN, "stop_animation", _svc_stop_animation)
    hass.services.async_register(DOMAIN, "set_segment_colors", _svc_set_segments)
    hass.services.async_register(DOMAIN, "scan_lan", _svc_scan_lan)

    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)

    if entry.data.get("auto_scan", True):
        entry.async_create_background_task(
            hass,
            coord.async_scan_lan(),
            "govee_studio_startup_scan",
        )

    return True


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Unload Govee Studio cleanly."""
    unload_ok = await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
    coord: GoveeStudioCoordinator | None = hass.data.get(DOMAIN, {}).pop("coordinator", None)
    if coord:
        await coord.async_shutdown()
    try:
        frontend.async_remove_panel(hass, PANEL_URL_PATH)
    except Exception:
        pass
    return unload_ok
