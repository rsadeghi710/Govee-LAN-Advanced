"""Local LAN UDP control engine for Govee lights (standard JSON, ptReal, Razer/DreamView)."""

from __future__ import annotations

import asyncio
import base64
import ipaddress
import json
import logging
import socket
import struct
from collections import defaultdict
from datetime import datetime, timezone
from typing import Any, Callable

from .const import (
    COMMAND_PORT,
    DEFAULT_RAINBOW_RING,
    DISCOVERY_PORT,
    LISTEN_PORT,
    MULTICAST_ADDR,
    RAZER_DISABLE_PT,
    RAZER_ENABLE_PT,
)

_LOGGER = logging.getLogger(__name__)

# Minimum gap (seconds) between back-to-back UDP commands to the same fixture
# so Govee MCUs (especially H60A1) do not drop packets.
COMMAND_GAP_SECONDS = 0.07


def is_valid_ipv4(value: str) -> bool:
    """Return True if value is a valid IPv4 address."""
    try:
        ipaddress.IPv4Address(value.strip())
        return True
    except ValueError:
        return False


def hex_to_rgb(hex_color: str) -> tuple[int, int, int]:
    """Convert #RRGGBB string to (r, g, b) tuple."""
    cleaned = (hex_color or "#FFB86C").strip().lstrip("#")
    if len(cleaned) == 3:
        cleaned = "".join(c * 2 for c in cleaned)
    if len(cleaned) != 6:
        return (255, 184, 108)
    try:
        return (
            int(cleaned[0:2], 16),
            int(cleaned[2:4], 16),
            int(cleaned[4:6], 16),
        )
    except ValueError:
        return (255, 184, 108)


def _scale_rgb(hex_color: str, factor: float) -> tuple[int, int, int]:
    """Scale an RGB color by a 0.0–1.0 brightness factor."""
    if factor <= 0.0:
        return (0, 0, 0)
    f = min(1.0, factor)
    r, g, b = hex_to_rgb(hex_color)
    return (
        max(0, min(255, round(r * f))),
        max(0, min(255, round(g * f))),
        max(0, min(255, round(b * f))),
    )


def _xor_checksum(data: list[int] | bytes) -> int:
    cs = 0
    for b in data:
        cs ^= b & 0xFF
    return cs & 0xFF


def encode_pt_real_segments(
    segment_colors: list[str],
    main_color: str,
    include_main: bool = True,
) -> list[str]:
    """Encode 20-byte XOR-checksummed Govee ptReal segment frames as base64.

    Groups segments that share the same RGB color into a single 7-byte
    little-endian bitmask packet (bytes 12..18) to dramatically cut UDP traffic.
    """
    all_colors = list(segment_colors) + ([main_color] if include_main else [])
    groups: dict[tuple[int, int, int], list[int]] = defaultdict(list)
    for idx, color in enumerate(all_colors):
        if idx >= 56:
            break
        groups[hex_to_rgb(color)].append(idx)

    packets: list[str] = []
    for (r, g, b), indices in groups.items():
        mask = 0
        for idx in indices:
            mask |= 1 << idx
        mask_bytes = [(mask >> (8 * i)) & 0xFF for i in range(7)]
        frame = [
            0x33, 0x05, 0x15, 0x01,
            r, g, b,
            0x00, 0x00, 0x00, 0x00, 0x00,
            *mask_bytes,
        ]
        frame.append(_xor_checksum(frame))
        packets.append(base64.b64encode(bytes(frame)).decode("ascii"))
    return packets


def encode_razer_rgb_packet(rgb_zones: list[tuple[int, int, int]], gradient: bool = True) -> str:
    """Encode a Govee Razer/DreamView 0xB0 RGB frame.

    Packet format:
      [0xBB, len_hi, len_lo, 0xB0, gradient(0|1), count, R, G, B, ..., XOR]
    where len = 2 + count * 3 (bytes following 0xB0).
    """
    capped = rgb_zones[:40]
    count = len(capped)
    length = 2 + count * 3
    payload = [
        0xBB,
        (length >> 8) & 0xFF,
        length & 0xFF,
        0xB0,
        0x01 if gradient else 0x00,
        count,
    ]
    for r, g, b in capped:
        payload.extend([max(0, min(255, int(r))), max(0, min(255, int(g))), max(0, min(255, int(b)))])
    payload.append(_xor_checksum(payload))
    return base64.b64encode(bytes(payload)).decode("ascii")


def encode_razer_packet(colors: list[str], gradient: bool = True) -> str:
    """Encode hex colors into a Govee Razer/DreamView 0xB0 RGB frame."""
    return encode_razer_rgb_packet([hex_to_rgb(c) for c in colors], gradient=gradient)


def build_device_rgb_zones(device: dict[str, Any]) -> list[tuple[int, int, int]]:
    """Compute per-zone RGB values with independent ring & main power/brightness scaling."""
    layout = device.get("layout_type", "ceiling_ring_main")
    segments = list(device.get("segments") or ["#FFB86C"])
    main_color = str(device.get("main_color") or segments[0])

    master = max(0.0, min(1.0, float(device.get("brightness", 100)) / 100.0))
    ring_on = bool(device.get("ring_power", True))
    main_on = bool(device.get("main_power", True))
    ring_b = max(0.0, min(1.0, float(device.get("ring_brightness", 80)) / 100.0))
    main_b = max(0.0, min(1.0, float(device.get("main_brightness", 80)) / 100.0))

    ring_factor = master * ring_b if ring_on else 0.0
    main_factor = master * main_b if main_on else 0.0

    ring_rgb = [_scale_rgb(c, ring_factor) for c in segments]
    if layout != "ceiling_ring_main":
        return ring_rgb

    main_rgb = _scale_rgb(main_color, main_factor)
    if device.get("main_zone_position", "last") == "first":
        return [main_rgb, *ring_rgb]
    return [*ring_rgb, main_rgb]


def _pick_standard_color(
    device: dict[str, Any],
    changed_keys: set[str] | None = None,
    prev_segments: list[str] | None = None,
) -> str:
    """Choose the best RGB hex to send in standard (single-color) LAN mode."""
    layout = device.get("layout_type", "ceiling_ring_main")
    segments = list(device.get("segments") or [])
    main_color = str(device.get("main_color") or (segments[0] if segments else "#FFB86C"))

    if layout != "ceiling_ring_main":
        return str(segments[0]) if segments else main_color

    if changed_keys is not None:
        if "main_color" in changed_keys and "segments" not in changed_keys:
            return main_color
        if "segments" in changed_keys and "main_color" not in changed_keys and segments:
            if prev_segments:
                for idx, col in enumerate(segments):
                    if idx >= len(prev_segments) or col.upper() != str(prev_segments[idx]).upper():
                        return str(col)
            return str(segments[0])

    return main_color


class _GoveeUdpProtocol(asyncio.DatagramProtocol):
    """Asyncio datagram protocol listening for Govee scan replies on UDP 4002."""

    def __init__(self, on_discovered: Callable[[dict[str, Any]], None]) -> None:
        self._on_discovered = on_discovered

    def datagram_received(self, data: bytes, addr: tuple[str, int]) -> None:
        try:
            payload = json.loads(data.decode("utf-8"))
        except Exception:
            return
        msg = payload.get("msg") if isinstance(payload, dict) else None
        if not isinstance(msg, dict) or msg.get("cmd") != "scan":
            return
        info = msg.get("data") or {}
        ip = str(info.get("ip") or addr[0])
        if not is_valid_ipv4(ip):
            return
        self._on_discovered(
            {
                "ip": ip,
                "device": str(info.get("device") or ""),
                "sku": str(info.get("sku") or "Unknown"),
                "bleVersionSoft": info.get("bleVersionSoft"),
                "wifiVersionSoft": info.get("wifiVersionSoft"),
            }
        )


class GoveeLanClient:
    """Manages local UDP discovery (4001/4002) and direct command dispatch (4003)."""

    def __init__(
        self,
        loop: asyncio.AbstractEventLoop,
        on_discovered: Callable[[dict[str, Any]], None] | None = None,
    ) -> None:
        self._loop = loop
        self._on_discovered_cb = on_discovered
        self._listen_transport: asyncio.DatagramTransport | None = None
        self._send_sock: socket.socket | None = None
        self._discovered: dict[str, dict[str, Any]] = {}
        self._ip_locks: dict[str, asyncio.Lock] = {}
        self._razer_active: set[str] = set()
        self.available: bool = False
        self.listen_bound: bool = False
        self.last_error: str | None = None
        self.last_sent_to: str | None = None
        self.last_sent_at: str | None = None
        self.last_cmd: str | None = None
        self.packets_sent: int = 0

    def _lock_for(self, ip: str) -> asyncio.Lock:
        lock = self._ip_locks.get(ip)
        if lock is None:
            lock = asyncio.Lock()
            self._ip_locks[ip] = lock
        return lock

    def get_status(self) -> dict[str, Any]:
        return {
            "available": self.available,
            "listen_bound": self.listen_bound,
            "last_error": self.last_error,
            "last_sent_to": self.last_sent_to,
            "last_sent_at": self.last_sent_at,
            "last_cmd": self.last_cmd,
            "packets_sent": self.packets_sent,
            "razer_active_ips": sorted(self._razer_active),
        }

    def _ensure_sender(self) -> socket.socket | None:
        """Create an independent unbound UDP sender socket so port 4002 conflicts never block control."""
        if self._send_sock is not None:
            return self._send_sock
        try:
            sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
            sock.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_TTL, struct.pack("b", 2))
            self._send_sock = sock
            self.available = True
            return sock
        except OSError as err:
            self.last_error = f"Sender socket error: {err}"
            self.available = False
            return None

    def _handle_discovered(self, info: dict[str, Any]) -> None:
        self._discovered[info["ip"]] = info
        if self._on_discovered_cb:
            self._on_discovered_cb(info)

    async def start(self) -> None:
        """Initialize sender socket and bind listener port 4002 for discovery replies."""
        self._ensure_sender()
        if self._listen_transport is not None:
            return
        sock: socket.socket | None = None
        try:
            sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            if hasattr(socket, "SO_REUSEPORT"):
                try:
                    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEPORT, 1)
                except OSError:
                    pass
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
            sock.bind(("0.0.0.0", LISTEN_PORT))
            mreq = struct.pack(
                "4s4s", socket.inet_aton(MULTICAST_ADDR), socket.inet_aton("0.0.0.0")
            )
            try:
                sock.setsockopt(socket.IPPROTO_IP, socket.IP_ADD_MEMBERSHIP, mreq)
            except OSError as err:
                _LOGGER.warning("Could not join multicast group %s: %s", MULTICAST_ADDR, err)
            sock.setblocking(False)

            loop = asyncio.get_running_loop()
            transport, _ = await loop.create_datagram_endpoint(
                lambda: _GoveeUdpProtocol(self._handle_discovered),
                sock=sock,
            )
            self._listen_transport = transport  # type: ignore[assignment]
            self.listen_bound = True
            self.last_error = None
        except OSError as err:
            if sock is not None:
                try:
                    sock.close()
                except Exception:
                    pass
            self.listen_bound = False
            self.last_error = (
                f"UDP port {LISTEN_PORT} unavailable ({err}). "
                "If another Govee LAN integration is running, pause it to scan or enter IPs manually — direct commands on port 4003 still work."
            )
            _LOGGER.warning("Govee Studio listener bind failed: %s", self.last_error)

    def stop(self) -> None:
        """Close UDP sockets cleanly."""
        if self._listen_transport is not None:
            try:
                self._listen_transport.close()
            except Exception:
                pass
            self._listen_transport = None
        if self._send_sock is not None:
            try:
                self._send_sock.close()
            except Exception:
                pass
            self._send_sock = None
        self._razer_active.clear()
        self.listen_bound = False
        self.available = False

    def _send_json(self, ip: str, port: int, payload: dict[str, Any]) -> bool:
        sock = self._ensure_sender()
        if not sock or not is_valid_ipv4(ip):
            return False
        target_port = int(port) if 1 <= int(port) <= 65535 else COMMAND_PORT
        try:
            raw = json.dumps(payload, separators=(",", ":")).encode("utf-8")
            sock.sendto(raw, (ip, target_port))
            self.packets_sent += 1
            if ip not in (MULTICAST_ADDR, "255.255.255.255"):
                self.last_sent_to = f"{ip}:{target_port}"
                self.last_sent_at = datetime.now(timezone.utc).isoformat()
                cmd = payload.get("msg", {}).get("cmd")
                if cmd:
                    self.last_cmd = str(cmd)
            return True
        except OSError as err:
            self.last_error = f"Send failed to {ip}:{target_port} ({err})"
            _LOGGER.debug("UDP send error to %s:%s -> %s", ip, target_port, err)
            return False

    async def scan(self, timeout: float = 2.4) -> list[dict[str, Any]]:
        """Send Govee multicast & broadcast scan probes twice and collect replies on 4002."""
        self._discovered.clear()
        await self.start()
        probe = {"msg": {"cmd": "scan", "data": {"account_topic": "reserve"}}}

        for _ in range(2):
            self._send_json(MULTICAST_ADDR, DISCOVERY_PORT, probe)
            self._send_json("255.255.255.255", DISCOVERY_PORT, probe)
            await asyncio.sleep(timeout / 2)

        return list(self._discovered.values())

    async def _ensure_razer_enabled_locked(self, ip: str, port: int) -> bool:
        """Send 0xB1 Enable Razer/DreamView packet before streaming 0xB0 frames."""
        if ip in self._razer_active:
            return True
        ok_on = self._send_json(ip, port, {"msg": {"cmd": "turn", "data": {"value": 1}}})
        await asyncio.sleep(0.09)
        ok_en = self._send_json(ip, port, {"msg": {"cmd": "razer", "data": {"pt": RAZER_ENABLE_PT}}})
        await asyncio.sleep(0.11)
        if ok_en:
            self._razer_active.add(ip)
        return ok_on or ok_en

    async def disable_razer(self, ip: str, port: int = COMMAND_PORT) -> None:
        """Cleanly exit Razer/DreamView mode so standard commands resume smoothly."""
        if not is_valid_ipv4(ip):
            return
        async with self._lock_for(ip):
            self._send_json(ip, port, {"msg": {"cmd": "razer", "data": {"pt": RAZER_DISABLE_PT}}})
            self._razer_active.discard(ip)
            await asyncio.sleep(COMMAND_GAP_SECONDS)

    async def send_razer_keepalive(self, device: dict[str, Any]) -> bool:
        """Refresh the current Razer/DreamView frame so the light never times out back to solid mode."""
        if not device.get("lan_enabled", False) or not device.get("power", False):
            return False
        if device.get("protocol_mode") != "razer":
            return False
        ip = str(device.get("ip", "")).strip()
        if not is_valid_ipv4(ip):
            return False
        port = int(device.get("port", COMMAND_PORT))
        zones = build_device_rgb_zones(device)
        pt = encode_razer_rgb_packet(zones, gradient=bool(device.get("razer_gradient", True)))
        async with self._lock_for(ip):
            if ip not in self._razer_active:
                await self._ensure_razer_enabled_locked(ip, port)
            return self._send_json(ip, port, {"msg": {"cmd": "razer", "data": {"pt": pt}}})

    async def test_device(
        self,
        ip: str,
        port: int = COMMAND_PORT,
        protocol_mode: str = "standard",
        main_zone_position: str = "last",
        segment_count: int = 13,
    ) -> dict[str, Any]:
        """Test connectivity: rainbow ring with main panel OFF in Razer mode, or sky blue in standard mode."""
        if not is_valid_ipv4(ip):
            return {"sent": False, "error": "Invalid IPv4 address."}
        async with self._lock_for(ip):
            if protocol_mode == "razer":
                self._razer_active.discard(ip)
                await self._ensure_razer_enabled_locked(ip, port)
                ring_rgb = [hex_to_rgb(DEFAULT_RAINBOW_RING[i % len(DEFAULT_RAINBOW_RING)]) for i in range(segment_count)]
                zones = [(0, 0, 0), *ring_rgb] if main_zone_position == "first" else [*ring_rgb, (0, 0, 0)]
                pt = encode_razer_rgb_packet(zones, gradient=True)
                ok = self._send_json(ip, port, {"msg": {"cmd": "razer", "data": {"pt": pt}}})
                return {
                    "sent": bool(ok),
                    "target": f"{ip}:{port}",
                    "mode": "razer",
                    "error": None if ok else self.last_error,
                }

            ok_turn = self._send_json(ip, port, {"msg": {"cmd": "turn", "data": {"value": 1}}})
            await asyncio.sleep(0.14)
            ok_bri = self._send_json(ip, port, {"msg": {"cmd": "brightness", "data": {"value": 85}}})
            await asyncio.sleep(0.14)
            ok_col = self._send_json(
                ip,
                port,
                {"msg": {"cmd": "colorwc", "data": {"color": {"r": 3, "g": 169, "b": 244}, "colorTemInKelvin": 0}}},
            )
        return {
            "sent": bool(ok_turn or ok_bri or ok_col),
            "target": f"{ip}:{port}",
            "mode": "standard",
            "error": None if (ok_turn or ok_bri or ok_col) else self.last_error,
        }

    async def apply_device_state(
        self,
        device: dict[str, Any],
        changed_keys: set[str] | None = None,
        prev_segments: list[str] | None = None,
        force_all: bool = False,
        is_animation_frame: bool = False,
    ) -> bool:
        """Dispatch power, brightness, and color/segment/Razer commands with safe pacing."""
        if not device.get("lan_enabled", False):
            return False
        ip = str(device.get("ip", "")).strip()
        if not is_valid_ipv4(ip):
            return False
        port = int(device.get("port", COMMAND_PORT))
        power = bool(device.get("power", True))
        protocol = device.get("protocol_mode", "standard")
        layout = device.get("layout_type", "ceiling_ring_main")
        keys = changed_keys or set()

        async with self._lock_for(ip):
            if not power:
                if ip in self._razer_active:
                    self._send_json(ip, port, {"msg": {"cmd": "razer", "data": {"pt": RAZER_DISABLE_PT}}})
                    self._razer_active.discard(ip)
                    await asyncio.sleep(COMMAND_GAP_SECONDS)
                return self._send_json(ip, port, {"msg": {"cmd": "turn", "data": {"value": 0}}})

            # 1) RAZER / DREAMVIEW DUAL-ZONE MODE (independent ring + main panel!)
            if protocol == "razer" and layout != "bulb":
                if not is_animation_frame or ip not in self._razer_active:
                    if force_all or "power" in keys or "protocol_mode" in keys or ip not in self._razer_active:
                        await self._ensure_razer_enabled_locked(ip, port)
                zones = build_device_rgb_zones(device)
                pt = encode_razer_rgb_packet(zones, gradient=bool(device.get("razer_gradient", True)))
                return self._send_json(ip, port, {"msg": {"cmd": "razer", "data": {"pt": pt}}})

            # Leaving Razer mode back to standard/ptReal
            if ip in self._razer_active:
                self._send_json(ip, port, {"msg": {"cmd": "razer", "data": {"pt": RAZER_DISABLE_PT}}})
                self._razer_active.discard(ip)
                await asyncio.sleep(COMMAND_GAP_SECONDS)

            want_power = force_all or (not changed_keys) or ("power" in keys)
            want_bri = force_all or (not changed_keys) or bool(
                keys & {"brightness", "ring_brightness", "main_brightness"}
            )
            want_color = force_all or (not changed_keys) or bool(
                keys & {"segments", "main_color", "color_temp_kelvin", "protocol_mode", "ring_power", "main_power"}
            )

            if is_animation_frame:
                want_power = False
                want_bri = force_all or bool(keys & {"brightness", "ring_brightness", "main_brightness"})
                want_color = True

            sent_any = False
            sent_prev = False

            async def _pace() -> None:
                nonlocal sent_prev
                if sent_prev:
                    await asyncio.sleep(COMMAND_GAP_SECONDS)
                sent_prev = True

            if want_power:
                await _pace()
                if self._send_json(ip, port, {"msg": {"cmd": "turn", "data": {"value": 1}}}):
                    sent_any = True

            if want_bri:
                master = int(device.get("brightness", 80))
                ring_b = int(device.get("ring_brightness", 80)) if device.get("ring_power", True) else 0
                main_b = int(device.get("main_brightness", 80)) if device.get("main_power", True) else 0
                effective_b = max(
                    1,
                    min(
                        100,
                        round(
                            (master / 100)
                            * (max(ring_b, main_b) if layout == "ceiling_ring_main" else ring_b)
                        ),
                    ),
                )
                await _pace()
                if self._send_json(
                    ip, port, {"msg": {"cmd": "brightness", "data": {"value": effective_b}}}
                ):
                    sent_any = True

            if want_color:
                segments = list(device.get("segments") or ["#FFB86C"])
                main_color = str(device.get("main_color") or segments[0])
                kelvin = device.get("color_temp_kelvin")

                if (protocol == "standard" or layout == "bulb") and kelvin and int(kelvin) > 0:
                    k_clamped = max(2000, min(9000, int(kelvin)))
                    await _pace()
                    if self._send_json(
                        ip,
                        port,
                        {
                            "msg": {
                                "cmd": "colorwc",
                                "data": {"color": {"r": 0, "g": 0, "b": 0}, "colorTemInKelvin": k_clamped},
                            }
                        },
                    ):
                        sent_any = True
                elif protocol == "standard" or layout == "bulb":
                    target_hex = _pick_standard_color(device, changed_keys, prev_segments)
                    r, g, b = hex_to_rgb(target_hex)
                    await _pace()
                    if self._send_json(
                        ip,
                        port,
                        {
                            "msg": {
                                "cmd": "colorwc",
                                "data": {"color": {"r": r, "g": g, "b": b}, "colorTemInKelvin": 0},
                            }
                        },
                    ):
                        sent_any = True
                else:
                    # ptReal grouped bitmask packets (paced so the MCU never overflows)
                    eff_ring = [c if device.get("ring_power", True) else "#000000" for c in segments]
                    eff_main = main_color if device.get("main_power", True) else "#000000"
                    packets = encode_pt_real_segments(
                        eff_ring, eff_main, include_main=(layout == "ceiling_ring_main")
                    )
                    for idx, pt in enumerate(packets):
                        if sent_prev or idx > 0:
                            await asyncio.sleep(0.04)
                        sent_prev = True
                        if self._send_json(
                            ip, port, {"msg": {"cmd": "ptReal", "data": {"command": [pt]}}}
                        ):
                            sent_any = True

            return sent_any
