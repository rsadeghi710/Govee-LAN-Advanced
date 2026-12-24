"""Persistent Home Assistant storage for Govee Studio devices, presets, and animations."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.helpers.storage import Store

from .const import (
    DEFAULT_AURORA_RING,
    DEFAULT_OCEAN_RING,
    DEFAULT_RAINBOW_RING,
    DEFAULT_SUNSET_RING,
    STORAGE_KEY,
    STORAGE_VERSION,
)

FAKE_SEED_DEVICES = {
    ("h60a1_living", "192.168.1.41"),
    ("h60a1_bedroom", "192.168.1.42"),
}


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def default_store_data() -> dict[str, Any]:
    """Return initial presets and animations with NO fake placeholder devices."""
    warm_ring = ["#FFB86C"] * 13
    return {
        "devices": [],
        "cloud_api_key": "",
        "cloud_last_sync": None,
        "presets": [
            {
                "id": "preset_warm_2700",
                "name": "2700K Standard Warm",
                "description": "Calibrated RGB warm white matching a classic incandescent ceiling bulb.",
                "category": "warm_white",
                "layout_type": "ceiling_ring_main",
                "ring_colors": list(warm_ring),
                "main_color": "#FFB86C",
                "ring_brightness": 75,
                "main_brightness": 90,
                "is_favorite": True,
                "created_at": _now_iso(),
            },
            {
                "id": "preset_warm_3000",
                "name": "3000K Evening Neutral",
                "description": "Clean warm-neutral illumination for living spaces.",
                "category": "warm_white",
                "layout_type": "ceiling_ring_main",
                "ring_colors": ["#FFC98B"] * 13,
                "main_color": "#FFC98B",
                "ring_brightness": 80,
                "main_brightness": 95,
                "is_favorite": False,
                "created_at": _now_iso(),
            },
            {
                "id": "preset_cozy_sunset",
                "name": "Sunset Ring + Warm Main",
                "description": "Amber-coral outer halo with a natural 2700K main panel.",
                "category": "static",
                "layout_type": "ceiling_ring_main",
                "ring_colors": list(DEFAULT_SUNSET_RING),
                "main_color": "#FFB86C",
                "ring_brightness": 85,
                "main_brightness": 90,
                "is_favorite": True,
                "created_at": _now_iso(),
            },
            {
                "id": "preset_nordic_sky",
                "name": "Nordic Sky Ring",
                "description": "Cool blue-cyan ring paired with neutral 4000K center panel.",
                "category": "static",
                "layout_type": "ceiling_ring_main",
                "ring_colors": list(DEFAULT_OCEAN_RING),
                "main_color": "#FFECD2",
                "ring_brightness": 70,
                "main_brightness": 85,
                "is_favorite": False,
                "created_at": _now_iso(),
            },
            {
                "id": "preset_cinema_dim",
                "name": "Cinema Halo",
                "description": "Subtle indigo outer ring with ultra-low warm main glow.",
                "category": "static",
                "layout_type": "ceiling_ring_main",
                "ring_colors": ["#1D4ED8", "#312E81", "#4338CA"] * 4 + ["#1D4ED8"],
                "main_color": "#FF9338",
                "ring_brightness": 35,
                "main_brightness": 10,
                "is_favorite": True,
                "created_at": _now_iso(),
            },
            {
                "id": "preset_rainbow_halo",
                "name": "Rainbow Halo (Main Off)",
                "description": "Full 13-segment rainbow outer ring with the center panel completely off.",
                "category": "static",
                "layout_type": "ceiling_ring_main",
                "ring_colors": list(DEFAULT_RAINBOW_RING),
                "main_color": "#FFB86C",
                "ring_brightness": 100,
                "main_brightness": 0,
                "main_power": False,
                "ring_power": True,
                "is_favorite": True,
                "created_at": _now_iso(),
            },
        ],
        "animations": [
            {
                "id": "anim_rainbow_spin",
                "name": "Rainbow Ring Spin",
                "description": "Smooth full-spectrum rainbow orbiting the H60A1 outer ring while your middle panel stays exactly how you set it.",
                "duration_ms": 5000,
                "fps": 12,
                "loop": True,
                "ring_only": True,
                "interpolation": "wave",
                "target_layout": "ceiling_ring_main",
                "keyframes": [
                    {
                        "id": "kf_rb_1",
                        "time_ms": 0,
                        "ring_colors": list(DEFAULT_RAINBOW_RING),
                        "main_color": "#FFB86C",
                        "ring_brightness": 100,
                        "main_brightness": 0,
                    },
                    {
                        "id": "kf_rb_2",
                        "time_ms": 2500,
                        "ring_colors": list(DEFAULT_RAINBOW_RING[6:] + DEFAULT_RAINBOW_RING[:6]),
                        "main_color": "#FFB86C",
                        "ring_brightness": 100,
                        "main_brightness": 0,
                    },
                ],
                "created_at": _now_iso(),
            },
            {
                "id": "anim_sunset_chase",
                "name": "Sunset Ring Chase",
                "description": "Amber-coral wave orbiting the outer H60A1 ring while center holds 2700K.",
                "duration_ms": 8000,
                "fps": 8,
                "loop": True,
                "interpolation": "wave",
                "target_layout": "ceiling_ring_main",
                "keyframes": [
                    {
                        "id": "kf_sc_1",
                        "time_ms": 0,
                        "ring_colors": list(DEFAULT_SUNSET_RING),
                        "main_color": "#FFB86C",
                        "ring_brightness": 85,
                        "main_brightness": 80,
                    },
                    {
                        "id": "kf_sc_2",
                        "time_ms": 4000,
                        "ring_colors": list(DEFAULT_SUNSET_RING[6:] + DEFAULT_SUNSET_RING[:6]),
                        "main_color": "#FFA64D",
                        "ring_brightness": 90,
                        "main_brightness": 75,
                    },
                ],
                "created_at": _now_iso(),
            },
            {
                "id": "anim_aurora_drift",
                "name": "Aurora Drift",
                "description": "Emerald, cyan, and violet tones gliding around the outer ring.",
                "duration_ms": 10000,
                "fps": 8,
                "loop": True,
                "interpolation": "ease",
                "target_layout": "ceiling_ring_main",
                "keyframes": [
                    {
                        "id": "kf_ad_1",
                        "time_ms": 0,
                        "ring_colors": list(DEFAULT_AURORA_RING),
                        "main_color": "#FFDDB0",
                        "ring_brightness": 80,
                        "main_brightness": 55,
                    },
                    {
                        "id": "kf_ad_2",
                        "time_ms": 5000,
                        "ring_colors": list(DEFAULT_AURORA_RING[5:] + DEFAULT_AURORA_RING[:5]),
                        "main_color": "#FFECD2",
                        "ring_brightness": 88,
                        "main_brightness": 50,
                    },
                ],
                "created_at": _now_iso(),
            },
            {
                "id": "anim_warm_breathe",
                "name": "Cozy Warm Breathing",
                "description": "Gentle pulse between 2200K candlelight and 2700K warm white.",
                "duration_ms": 6000,
                "fps": 6,
                "loop": True,
                "interpolation": "ease",
                "target_layout": "ceiling_ring_main",
                "keyframes": [
                    {
                        "id": "kf_wb_1",
                        "time_ms": 0,
                        "ring_colors": ["#FF9338"] * 13,
                        "main_color": "#FFA64D",
                        "ring_brightness": 38,
                        "main_brightness": 45,
                    },
                    {
                        "id": "kf_wb_2",
                        "time_ms": 3000,
                        "ring_colors": ["#FFC98B"] * 13,
                        "main_color": "#FFB86C",
                        "ring_brightness": 82,
                        "main_brightness": 85,
                    },
                ],
                "created_at": _now_iso(),
            },
        ],
    }


class GoveeStudioStore:
    """Thin wrapper around Home Assistant's Store helper."""

    def __init__(self, hass: HomeAssistant) -> None:
        self._store: Store[dict[str, Any]] = Store(hass, STORAGE_VERSION, STORAGE_KEY)

    async def async_load(self) -> dict[str, Any]:
        """Load existing store data and automatically prune v1.0.0 placeholder devices."""
        data = await self._store.async_load()
        if not isinstance(data, dict) or "devices" not in data:
            data = default_store_data()
            await self._store.async_save(data)
            return data

        original_devices = list(data.get("devices") or [])
        cleaned = [
            d
            for d in original_devices
            if not (
                (d.get("id"), d.get("ip")) in FAKE_SEED_DEVICES
                and not d.get("lan_enabled", False)
            )
        ]
        if len(cleaned) != len(original_devices):
            data["devices"] = cleaned
            await self._store.async_save(data)

        # Ensure upgraded installs receive the Rainbow Ring Spin animation & Rainbow Halo preset
        mutated = False
        defaults = default_store_data()
        existing_anim_ids = {a.get("id") for a in data.get("animations", [])}
        if "anim_rainbow_spin" not in existing_anim_ids:
            rb_anim = next(a for a in defaults["animations"] if a["id"] == "anim_rainbow_spin")
            data.setdefault("animations", []).insert(0, rb_anim)
            mutated = True
        existing_preset_ids = {p.get("id") for p in data.get("presets", [])}
        if "preset_rainbow_halo" not in existing_preset_ids:
            rb_preset = next(p for p in defaults["presets"] if p["id"] == "preset_rainbow_halo")
            data.setdefault("presets", []).insert(0, rb_preset)
            mutated = True
        if "cloud_api_key" not in data:
            data["cloud_api_key"] = ""
            mutated = True
        if "cloud_last_sync" not in data:
            data["cloud_last_sync"] = None
            mutated = True
        if mutated:
            await self._store.async_save(data)
        return data

    async def async_save(self, data: dict[str, Any]) -> None:
        """Persist current store state."""
        await self._store.async_save(data)
