#!/usr/bin/env python3
"""Interactive local-LAN probe for Govee H60A1 (and similar ring+main ceiling lights).

Zero dependencies (Python 3 stdlib only). Sends one test command at a time to
your light's UDP port 4003, prints any packets the light sends back, asks if the
light visibly responded, and prints a one-line summary you can paste back.

Usage:
    python3 probe_h60a1.py 192.168.1.50
    python3 probe_h60a1.py 192.168.1.50 --auto   # run without prompts (observe lights)
"""

from __future__ import annotations

import argparse
import base64
import ipaddress
import json
import socket
import sys
import time

CMD_PORT = 4003
LISTEN_PORT = 4002


def xor_cs(data: list[int] | bytes) -> int:
    cs = 0
    for b in data:
        cs ^= b & 0xFF
    return cs & 0xFF


def b64(frame: list[int]) -> str:
    return base64.b64encode(bytes(frame)).decode("ascii")


def pt_frame(body: list[int]) -> str:
    """Pad to 19 bytes and append XOR checksum byte (20 bytes total)."""
    padded = list(body[:19]) + [0] * max(0, 19 - len(body))
    padded.append(xor_cs(padded))
    return b64(padded)


def razer_enable(on: bool) -> str:
    frame = [0xBB, 0x00, 0x01, 0xB1, 0x01 if on else 0x00]
    frame.append(xor_cs(frame))
    return b64(frame)


def razer_rgb(zones: list[tuple[int, int, int]], gradient: int) -> str:
    count = len(zones)
    length = 2 + count * 3
    frame = [0xBB, (length >> 8) & 0xFF, length & 0xFF, 0xB0, gradient & 1, count]
    for r, g, b in zones:
        frame.extend([r, g, b])
    frame.append(xor_cs(frame))
    return b64(frame)


def pt_seg_15(rgb: tuple[int, int, int], mask_bytes: list[int], flag: int = 0x01) -> str:
    r, g, b = rgb
    # Bytes: 0=33 1=05 2=15 3=flag 4..6=RGB 7..11=0 12..18=mask 19=xor
    head = [0x33, 0x05, 0x15, flag, r, g, b, 0, 0, 0, 0, 0]
    head.extend((mask_bytes + [0] * 7)[:7])
    return pt_frame(head)


def make_listen_sock() -> tuple[socket.socket, int]:
    for port in (LISTEN_PORT, 0):
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            sock.bind(("0.0.0.0", port))
            sock.settimeout(0.35)
            return sock, sock.getsockname()[1]
        except OSError:
            sock.close()
    raise RuntimeError("Could not bind UDP listener socket")


def drain_replies(sock: socket.socket, wait_s: float = 0.8) -> list[str]:
    deadline = time.monotonic() + wait_s
    replies: list[str] = []
    while time.monotonic() < deadline:
        try:
            data, addr = sock.recvfrom(4096)
        except socket.timeout:
            continue
        except OSError:
            break
        text = data.decode("utf-8", errors="replace").strip()
        replies.append(f"{addr[0]}:{addr[1]} -> {text}")
    return replies


def send_json(sock: socket.socket, ip: str, payload: dict) -> None:
    raw = json.dumps(payload, separators=(",", ":")).encode("utf-8")
    sock.sendto(raw, (ip, CMD_PORT))


def main() -> int:
    parser = argparse.ArgumentParser(description="Probe a Govee H60A1 over local UDP 4003.")
    parser.add_argument("ip", help="Local IPv4 address of the H60A1 light")
    parser.add_argument("--auto", action="store_true", help="Pause 3s between tests instead of asking y/n")
    args = parser.parse_args()

    try:
        ipaddress.IPv4Address(args.ip)
    except ValueError:
        print(f"ERROR: '{args.ip}' is not a valid IPv4 address.", file=sys.stderr)
        return 2

    send_sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
    listen_sock, bound_port = make_listen_sock()
    print(f"Probing {args.ip}:{CMD_PORT} (listening on UDP {bound_port})")
    if bound_port != LISTEN_PORT:
        print(f"  NOTE: Port {LISTEN_PORT} was busy; replies from Govee may not arrive here,")
        print("        but outbound commands on port 4003 still test the light directly.")

    results: dict[str, str] = {}

    def ask(test_id: str, prompt: str) -> None:
        if args.auto:
            print(f"  [auto] Observing {test_id} for 3s...")
            time.sleep(3.0)
            results[test_id] = "AUTO"
            return
        ans = input(f"  {prompt} [y/n/note]: ").strip()
        results[test_id] = ans or "?"

    rainbow_13 = [
        (255, 0, 128), (255, 0, 255), (157, 0, 255), (75, 0, 255), (0, 102, 255),
        (0, 204, 255), (0, 255, 204), (0, 255, 102), (128, 255, 0), (255, 238, 0),
        (255, 153, 0), (255, 51, 0), (255, 0, 64),
    ]

    # 1. devStatus
    print("\n[1] Sending devStatus query...")
    send_json(send_sock, args.ip, {"msg": {"cmd": "devStatus", "data": {}}})
    replies = drain_replies(listen_sock, 1.2)
    if replies:
        for r in replies:
            print("  REPLY:", r)
        results["1_devStatus"] = "REPLY"
    else:
        print("  (no UDP reply received — normal on some VLANs or if port 4002 is busy)")
        results["1_devStatus"] = "NONE"

    # 2. Baseline turn ON + sky blue via colorwc
    print("\n[2] Baseline LAN: turn ON, brightness 80, sky blue (#03A9F4) via colorwc...")
    send_json(send_sock, args.ip, {"msg": {"cmd": "turn", "data": {"value": 1}}})
    time.sleep(0.15)
    send_json(send_sock, args.ip, {"msg": {"cmd": "brightness", "data": {"value": 80}}})
    time.sleep(0.15)
    send_json(send_sock, args.ip, {"msg": {"cmd": "colorwc", "data": {"color": {"r": 3, "g": 169, "b": 244}, "colorTemInKelvin": 0}}})
    ask("2_colorwc", "Did the WHOLE light turn sky blue?")

    # 3. Razer / DreamView variants
    razer_variants = [
        ("3A_razer_13_g0", rainbow_13, 0, "13 zones, gradient=0"),
        ("3B_razer_13_g1", rainbow_13, 1, "13 zones, gradient=1"),
        ("3C_razer_14_g0", rainbow_13 + [(0, 0, 0)], 0, "14 zones (13 rainbow + black main), gradient=0"),
        ("3D_razer_14_g1", rainbow_13 + [(0, 0, 0)], 1, "14 zones (13 rainbow + black main), gradient=1"),
        ("3E_razer_14_first", [(0, 0, 0)] + rainbow_13, 0, "14 zones (black main FIRST + 13 rainbow), gradient=0"),
        ("3F_razer_20_g0", (rainbow_13 + rainbow_13)[:20], 0, "20 zones (H60A4-style), gradient=0"),
    ]
    print("\n[3] Testing Razer/DreamView 0xB1 + 0xB0 variants...")
    for tid, zones, grad, desc in razer_variants:
        print(f"  -> {tid}: {desc}")
        send_json(send_sock, args.ip, {"msg": {"cmd": "razer", "data": {"pt": razer_enable(True)}}})
        time.sleep(0.15)
        send_json(send_sock, args.ip, {"msg": {"cmd": "razer", "data": {"pt": razer_rgb(zones, grad)}}})
        ask(tid, "Did the ring show rainbow (or split from main)?")
    send_json(send_sock, args.ip, {"msg": {"cmd": "razer", "data": {"pt": razer_enable(False)}}})
    time.sleep(0.2)

    # 4. ptReal variants
    print("\n[4] Testing ptReal (BLE-over-UDP) variants...")

    # 4A: whole-light RGB via ptReal (33 05 02) -> MAGENTA
    print("  -> 4A_ptReal_rgb: 33 05 02 magenta (tests if firmware accepts ptReal AT ALL)")
    send_json(send_sock, args.ip, {"msg": {"cmd": "ptReal", "data": {"command": [pt_frame([0x33, 0x05, 0x02, 255, 0, 255])]}}})
    ask("4A_ptReal_rgb", "Did the light turn magenta?")

    # 4B: 33 05 15 01 with bitmask at bytes 12..18 (red segs 0..6, blue segs 7..12)
    print("  -> 4B_ptReal_15_le: 33 05 15 01 red(0..6) + blue(7..12), little-endian mask")
    send_json(send_sock, args.ip, {"msg": {"cmd": "ptReal", "data": {"command": [
        pt_seg_15((255, 0, 0), [0x7F, 0x00]),
        pt_seg_15((0, 0, 255), [0x80, 0x1F]),
    ]}}})
    ask("4B_ptReal_15_le", "Did the ring split red & blue?")

    # 4C: 33 05 15 01 single-list, bytes 12..13 = 0xFF 0x1F (all 13 segs green)
    print("  -> 4C_ptReal_15_all_green: 33 05 15 01 green mask 0xFF 0x7F")
    send_json(send_sock, args.ip, {"msg": {"cmd": "ptReal", "data": {"command": [
        pt_seg_15((0, 255, 0), [0xFF, 0x7F]),
    ]}}})
    ask("4C_ptReal_15_all_green", "Did the ring or light turn green?")

    # 4D: 33 05 0B (legacy left/right zone bytes) -> yellow 0..6, cyan 7..12
    print("  -> 4D_ptReal_0b: 33 05 0B yellow(0..6) + cyan(7..12)")
    send_json(send_sock, args.ip, {"msg": {"cmd": "ptReal", "data": {"command": [
        pt_frame([0x33, 0x05, 0x0B, 255, 220, 0, 0, 6]),
        pt_frame([0x33, 0x05, 0x0B, 0, 255, 255, 7, 12]),
    ]}}})
    ask("4D_ptReal_0b", "Did the ring split yellow & cyan?")

    # 4E: Separate single-packet 33 05 15 01 with 150ms gap + 0x02 brightness
    print("  -> 4E_ptReal_15_paced: paced 33 05 15 01 red/green alternating (150ms apart)")
    send_json(send_sock, args.ip, {"msg": {"cmd": "ptReal", "data": {"command": [pt_seg_15((255, 0, 0), [0x55, 0x05])]}}})
    time.sleep(0.18)
    send_json(send_sock, args.ip, {"msg": {"cmd": "ptReal", "data": {"command": [pt_seg_15((0, 255, 0), [0xAA, 0x0A])]}}})
    ask("4E_ptReal_15_paced", "Did the ring alternate red & green?")

    # Final devStatus check
    send_json(send_sock, args.ip, {"msg": {"cmd": "devStatus", "data": {}}})
    end_replies = drain_replies(listen_sock, 0.8)
    if end_replies:
        print("\n[END] devStatus replies:")
        for r in end_replies:
            print("  REPLY:", r)

    # Restore neutral warm white
    send_json(send_sock, args.ip, {"msg": {"cmd": "colorwc", "data": {"color": {"r": 0, "g": 0, "b": 0}, "colorTemInKelvin": 2700}}})

    print("\n================ COPY THIS LINE BACK ================")
    print("RESULTS: " + ", ".join(f"{k}={v}" for k, v in results.items()))
    print("=====================================================")

    send_sock.close()
    listen_sock.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
