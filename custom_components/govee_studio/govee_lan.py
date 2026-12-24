"""Local LAN UDP control engine for Govee lights (standard JSON, ptReal, Razer)."""

from __future__ import annotations

import asyncio
import base64
import ipaddress
import json
import logging
import socket
import struct
from datetime import datetime, timezone
from typing import Any, Callable

from .const import COMMAND_PORT, DISCOVERY_PORT, LISTEN_PORT, MULTICAST_ADDR

_LOGGER = logging.getLogger(__name__)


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
    """Encode 20-byte XOR-checksummed Govee ptReal segment frames as base64."""
    packets: list[str] = []
    all_colors = list(segment_colors) + ([main_color] if include_main else [])
    for idx, color in enumerate(all_colors):
        r, g, b = hex_to_rgb(color)
        seg_mask_lo = (1 << idx) if idx < 8 else 0
        seg_mask_hi = (1 << (idx - 8)) if 8 <= idx < 16 else 0
        frame = [
            0x33, 0x05, 0x15, 0x01,
            r, g, b,
            0x00, 0x00, 0x00, 0x00, 0x00,
            seg_mask_lo, seg_mask_hi,
            0x00, 0x00, 0x00, 0x00, 0x00,
        ]
        frame.append(_xor_checksum(frame))
        packets.append(base64.b64encode(bytes(frame)).decode("ascii"))
    return packets


def encode_razer_packet(colors: list[str]) -> str:
    """Encode a Razer Chroma real-time streaming packet (0xBB 0x00 header)."""
    capped = colors[:40]
    count = len(capped)
    payload = [0xBB, 0x00, 1 + count * 3, 0xB0, 0x00, count]
    for color in capped:
        r, g, b = hex_to_rgb(color)
        payload.extend([r, g, b])
    payload.append(_xor_checksum(payload))
    return base64.b64encode(bytes(payload)).decode("ascii")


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
        self.available: bool = False
        self.listen_bound: bool = False
        self.last_error: str | None = None
        self.last_sent_to: str | None = None
        self.last_sent_at: str | None = None
        self.packets_sent: int = 0

    def get_status(self) -> dict[str, Any]:
        return {
            "available": self.available,
            "listen_bound": self.listen_bound,
            "last_error": self.last_error,
            "last_sent_to": self.last_sent_to,
            "last_sent_at": self.last_sent_at,
            "packets_sent": self.packets_sent,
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

            transport, _ = await self._loop.create_datagram_endpoint(
                lambda: _GoveeUdpProtocol(self._handle_discovered),
                sock=sock,
            )
            self._listen_transport = transport  # type: ignore[assignment]
            self.listen_bound = True
            self.last_error = None
        except OSError as err:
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

        # Send twice across both multicast and subnet broadcast for maximum reliability
        for _ in range(2):
            self._send_json(MULTICAST_ADDR, DISCOVERY_PORT, probe)
            self._send_json("255.255.255.255", DISCOVERY_PORT, probe)
            await asyncio.sleep(timeout / 2)

        return list(self._discovered.values())

    async def test_device(self, ip: str, port: int = COMMAND_PORT) -> dict[str, Any]:
        """Send an unmistakable official LAN test sequence (on -> bright -> sky blue -> warm white)."""
        if not is_valid_ipv4(ip):
            return {"sent": False, "error": "Invalid IPv4 address."}
        ok_turn = self._send_json(ip, port, {"msg": {"cmd": "turn", "data": {"value": 1}}})
        await asyncio.sleep(0.08)
        ok_bri = self._send_json(ip, port, {"msg": {"cmd": "brightness", "data": {"value": 85}}})
        await asyncio.sleep(0.08)
        ok_col = self._send_json(
            ip,
            port,
            {"msg": {"cmd": "colorwc", "data": {"color": {"r": 3, "g": 169, "b": 244}, "colorTemInKelvin": 0}}},
        )
        return {
            "sent": bool(ok_turn or ok_bri or ok_col),
            "target": f"{ip}:{port}",
            "error": None if (ok_turn or ok_bri or ok_col) else self.last_error,
        }

    async def apply_device_state(self, device: dict[str, Any]) -> bool:
        """Dispatch power, brightness, and color/segment frame to one Govee device."""
        if not device.get("lan_enabled", False):
            return False
        ip = str(device.get("ip", "")).strip()
        port = int(device.get("port", COMMAND_PORT))
        power = bool(device.get("power", True))

        if not power:
            return self._send_json(ip, port, {"msg": {"cmd": "turn", "data": {"value": 0}}})

        master = int(device.get("brightness", 80))
        ring_b = int(device.get("ring_brightness", 80))
        main_b = int(device.get("main_brightness", 80))
        layout = device.get("layout_type", "ceiling_ring_main")
        effective_b = max(
            1,
            min(
                100,
                round((master / 100) * (max(ring_b, main_b) if layout == "ceiling_ring_main" else ring_b)),
            ),
        )

        ok_on = self._send_json(ip, port, {"msg": {"cmd": "turn", "data": {"value": 1}}})
        ok_bri = self._send_json(ip, port, {"msg": {"cmd": "brightness", "data": {"value": effective_b}}})

        protocol = device.get("protocol_mode", "standard")
        segments = list(device.get("segments") or ["#FFB86C"])
        main_color = str(device.get("main_color") or segments[0])

        if protocol == "standard" or layout == "bulb":
            r, g, b = hex_to_rgb(main_color if layout == "ceiling_ring_main" else segments[0])
            ok_col = self._send_json(
                ip,
                port,
                {"msg": {"cmd": "colorwc", "data": {"color": {"r": r, "g": g, "b": b}, "colorTemInKelvin": 0}}},
            )
            return ok_on or ok_bri or ok_col

        if protocol == "razer":
            combined = segments + ([main_color] if layout == "ceiling_ring_main" else [])
            pt = encode_razer_packet(combined)
            return self._send_json(ip, port, {"msg": {"cmd": "razer", "data": {"pt": pt}}}) or ok_on

        # ptReal segment packet dispatch
        packets = encode_pt_real_segments(segments, main_color, include_main=(layout == "ceiling_ring_main"))
        sent_any = False
        for pt in packets:
            if self._send_json(ip, port, {"msg": {"cmd": "ptReal", "data": {"command": [pt]}}}):
                sent_any = True
        return sent_any or ok_on
