"""Authenticated REST API views for the Govee Studio Home Assistant panel."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any

from homeassistant.components.http import HomeAssistantView
from homeassistant.core import HomeAssistant

from .const import DOMAIN, WARM_WHITE_SWATCHES
from .coordinator import GoveeStudioCoordinator
from .govee_cloud import GoveeCloudError


def _get_coordinator(hass: HomeAssistant) -> GoveeStudioCoordinator:
    return hass.data[DOMAIN]["coordinator"]


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


class GoveeStudioBootstrapView(HomeAssistantView):
    url = "/api/govee_studio/bootstrap"
    name = "api:govee_studio:bootstrap"
    requires_auth = True

    async def get(self, request):
        coord = _get_coordinator(request.app["hass"])
        return self.json(
            {
                "devices": coord.data["devices"],
                "presets": coord.data["presets"],
                "animations": coord.data["animations"],
                "warm_whites": WARM_WHITE_SWATCHES,
                "playback": coord.playback,
                "lan_status": coord.lan.get_status(),
                "cloud": coord.get_cloud_status(),
            }
        )


class GoveeStudioCloudConfigView(HomeAssistantView):
    url = "/api/govee_studio/cloud"
    name = "api:govee_studio:cloud"
    requires_auth = True

    async def post(self, request):
        coord = _get_coordinator(request.app["hass"])
        body = await request.json() if request.can_read_body else {}
        api_key = str((body or {}).get("api_key") or "").strip()
        try:
            res = await coord.async_set_cloud_api_key(api_key)
        except GoveeCloudError as err:
            return self.json({"error": str(err), "cloud": coord.get_cloud_status()}, status_code=400)
        return self.json(res)

    async def delete(self, request):
        coord = _get_coordinator(request.app["hass"])
        await coord.async_clear_cloud_api_key()
        return self.json({"disconnected": True, "cloud": coord.get_cloud_status(), "devices": coord.data["devices"]})


class GoveeStudioCloudSyncView(HomeAssistantView):
    url = "/api/govee_studio/cloud/sync"
    name = "api:govee_studio:cloud_sync"
    requires_auth = True

    async def post(self, request):
        coord = _get_coordinator(request.app["hass"])
        try:
            res = await coord.async_sync_cloud()
        except GoveeCloudError as err:
            return self.json({"error": str(err), "cloud": coord.get_cloud_status()}, status_code=502)
        return self.json(res)


class GoveeStudioCloudSceneApplyView(HomeAssistantView):
    url = "/api/govee_studio/devices/{device_id}/scene"
    name = "api:govee_studio:device_scene"
    requires_auth = True

    async def post(self, request, device_id: str):
        coord = _get_coordinator(request.app["hass"])
        body = await request.json() if request.can_read_body else {}
        scene_name = str((body or {}).get("name") or "").strip()
        if not scene_name:
            return self.json({"error": "Scene name is required"}, status_code=400)
        try:
            res = await coord.async_apply_cloud_scene(device_id, scene_name)
        except KeyError as err:
            return self.json({"error": str(err)}, status_code=404)
        except GoveeCloudError as err:
            return self.json({"error": str(err), "cloud": coord.get_cloud_status()}, status_code=502)
        return self.json(res)


class GoveeStudioDevicesView(HomeAssistantView):
    url = "/api/govee_studio/devices"
    name = "api:govee_studio:devices"
    requires_auth = True

    async def get(self, request):
        coord = _get_coordinator(request.app["hass"])
        return self.json({"devices": coord.data["devices"]})

    async def post(self, request):
        coord = _get_coordinator(request.app["hass"])
        body = await request.json()
        try:
            dev = await coord.async_add_device(body or {})
        except ValueError as err:
            return self.json({"error": str(err)}, status_code=400)
        return self.json(dev, status_code=201)


class GoveeStudioDeviceDetailView(HomeAssistantView):
    url = "/api/govee_studio/devices/{device_id}"
    name = "api:govee_studio:device_detail"
    requires_auth = True

    async def put(self, request, device_id: str):
        coord = _get_coordinator(request.app["hass"])
        body = await request.json()
        try:
            dev = await coord.async_update_device_state(device_id, body or {})
        except KeyError:
            return self.json({"error": "Device not found"}, status_code=404)
        except ValueError as err:
            return self.json({"error": str(err)}, status_code=400)
        except GoveeCloudError as err:
            return self.json({"error": str(err), "cloud": coord.get_cloud_status()}, status_code=502)
        return self.json(
            {
                "device": dev,
                "lan_status": coord.lan.get_status(),
                "cloud": coord.get_cloud_status(),
                **dev,
            }
        )

    async def delete(self, request, device_id: str):
        coord = _get_coordinator(request.app["hass"])
        deleted = await coord.async_delete_device(device_id)
        if not deleted:
            return self.json({"error": "Device not found"}, status_code=404)
        return self.json({"deleted": True})


class GoveeStudioDeviceTestView(HomeAssistantView):
    url = "/api/govee_studio/devices/{device_id}/test"
    name = "api:govee_studio:device_test"
    requires_auth = True

    async def post(self, request, device_id: str):
        coord = _get_coordinator(request.app["hass"])
        try:
            res = await coord.async_test_device(device_id)
        except KeyError:
            return self.json({"error": "Device not found"}, status_code=404)
        except ValueError as err:
            return self.json({"error": str(err)}, status_code=400)
        except GoveeCloudError as err:
            return self.json({"error": str(err), "cloud": coord.get_cloud_status()}, status_code=502)
        return self.json(res)


class GoveeStudioScanView(HomeAssistantView):
    url = "/api/govee_studio/scan"
    name = "api:govee_studio:scan"
    requires_auth = True

    async def post(self, request):
        coord = _get_coordinator(request.app["hass"])
        result = await coord.async_scan_lan()
        return self.json({**result, "devices": coord.data["devices"]})


class GoveeStudioPresetsView(HomeAssistantView):
    url = "/api/govee_studio/presets"
    name = "api:govee_studio:presets"
    requires_auth = True

    async def post(self, request):
        coord = _get_coordinator(request.app["hass"])
        body: dict[str, Any] = await request.json()
        preset = {
            "id": f"preset_{uuid.uuid4().hex[:6]}",
            "name": str(body.get("name") or "Custom Preset").strip(),
            "description": str(body.get("description") or "").strip(),
            "category": body.get("category") or "static",
            "layout_type": body.get("layout_type") or "ceiling_ring_main",
            "ring_colors": body.get("ring_colors") or ["#FFB86C"] * 13,
            "main_color": body.get("main_color") or "#FFB86C",
            "ring_brightness": int(body.get("ring_brightness", 80)),
            "main_brightness": int(body.get("main_brightness", 80)),
            "ring_power": bool(body.get("ring_power", True)),
            "main_power": bool(body.get("main_power", True)),
            "is_favorite": bool(body.get("is_favorite", False)),
            "created_at": _now_iso(),
        }
        coord.data["presets"].insert(0, preset)
        await coord.async_save()
        return self.json(preset, status_code=201)


class GoveeStudioPresetApplyView(HomeAssistantView):
    url = "/api/govee_studio/presets/{preset_id}/apply"
    name = "api:govee_studio:preset_apply"
    requires_auth = True

    async def post(self, request, preset_id: str):
        coord = _get_coordinator(request.app["hass"])
        body = await request.json() if request.can_read_body else {}
        try:
            count = await coord.async_apply_preset(preset_id, (body or {}).get("device_ids"))
        except KeyError:
            return self.json({"error": "Preset not found"}, status_code=404)
        except GoveeCloudError as err:
            return self.json({"error": str(err), "cloud": coord.get_cloud_status()}, status_code=502)
        return self.json({"applied": True, "count": count, "devices": coord.data["devices"], "cloud": coord.get_cloud_status()})


class GoveeStudioPresetDeleteView(HomeAssistantView):
    url = "/api/govee_studio/presets/{preset_id}"
    name = "api:govee_studio:preset_delete"
    requires_auth = True

    async def delete(self, request, preset_id: str):
        coord = _get_coordinator(request.app["hass"])
        coord.data["presets"] = [p for p in coord.data["presets"] if p["id"] != preset_id]
        await coord.async_save()
        return self.json({"deleted": True})


class GoveeStudioAnimationsView(HomeAssistantView):
    url = "/api/govee_studio/animations"
    name = "api:govee_studio:animations"
    requires_auth = True

    async def post(self, request):
        coord = _get_coordinator(request.app["hass"])
        body = await request.json()
        anim = {
            "id": body.get("id") or f"anim_{uuid.uuid4().hex[:6]}",
            "name": str(body.get("name") or "Custom Animation").strip(),
            "description": str(body.get("description") or "").strip(),
            "duration_ms": max(500, int(body.get("duration_ms", 6000))),
            "fps": max(1, min(20, int(body.get("fps", 12)))),
            "loop": bool(body.get("loop", True)),
            "ring_only": bool(body.get("ring_only", False)),
            "interpolation": body.get("interpolation", "wave"),
            "target_layout": body.get("target_layout", "ceiling_ring_main"),
            "keyframes": body.get("keyframes") or [],
            "created_at": _now_iso(),
        }
        existing_idx = next(
            (i for i, a in enumerate(coord.data["animations"]) if a["id"] == anim["id"]), None
        )
        if existing_idx is not None:
            coord.data["animations"][existing_idx] = anim
        else:
            coord.data["animations"].insert(0, anim)
        await coord.async_save()
        return self.json(anim)


class GoveeStudioAnimationPlayView(HomeAssistantView):
    url = "/api/govee_studio/animations/{animation_id}/play"
    name = "api:govee_studio:animation_play"
    requires_auth = True

    async def post(self, request, animation_id: str):
        coord = _get_coordinator(request.app["hass"])
        body = await request.json() if request.can_read_body else {}
        try:
            pb = await coord.async_play_animation(animation_id, (body or {}).get("device_ids"))
        except KeyError:
            return self.json({"error": "Animation not found"}, status_code=404)
        return self.json({"playback": pb})


class GoveeStudioAnimationStopView(HomeAssistantView):
    url = "/api/govee_studio/animations/stop"
    name = "api:govee_studio:animation_stop"
    requires_auth = True

    async def post(self, request):
        coord = _get_coordinator(request.app["hass"])
        await coord.async_stop_animation()
        return self.json({"stopped": True})


def async_register_views(hass: HomeAssistant) -> None:
    """Register all HTTP views under /api/govee_studio/."""
    for view_cls in (
        GoveeStudioBootstrapView,
        GoveeStudioCloudConfigView,
        GoveeStudioCloudSyncView,
        GoveeStudioCloudSceneApplyView,
        GoveeStudioDevicesView,
        GoveeStudioDeviceDetailView,
        GoveeStudioDeviceTestView,
        GoveeStudioScanView,
        GoveeStudioPresetsView,
        GoveeStudioPresetApplyView,
        GoveeStudioPresetDeleteView,
        GoveeStudioAnimationsView,
        GoveeStudioAnimationPlayView,
        GoveeStudioAnimationStopView,
    ):
        hass.http.register_view(view_cls)
