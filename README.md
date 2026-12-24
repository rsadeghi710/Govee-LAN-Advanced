# Govee Studio for Home Assistant (HACS)

Control your **Govee H60A1 ceiling lights** (outer ring segments and center main light independently) plus all other LAN-enabled Govee fixtures directly inside Home Assistant—with no cloud required.

## Install via HACS (Custom Repository)

1. Open **HACS** in Home Assistant.
2. Click the **⋮** menu (top right) → **Custom repositories**.
3. Paste your GitHub repository URL and set **Category** to **Integration**.
4. Search for **Govee Studio** in HACS and click **Download**.
5. **Restart Home Assistant**.
6. Go to **Settings → Devices & Services → Add Integration** → search **Govee Studio**.
7. Open **Govee Studio** from the Home Assistant sidebar to paint segments, tune warm-white RGB presets, build animations on the timeline, and manage LAN control per device.

## Enable Local LAN Control on Each Govee Light

1. Open the **Govee Home** app on your phone.
2. Open each light (including both **H60A1** ceiling lights) → **Settings**.
3. Toggle **LAN Control** **ON** and wait ~30 seconds.
4. Click **Scan LAN** inside Govee Studio (uses UDP multicast `239.255.255.250:4001`, replies on `4002`, commands on `4003`).

## What Gets Created in Home Assistant

- **Sidebar Panel**: Full **Govee Studio** UI embedded natively inside Home Assistant (automatically inherits your HA login and dark/light theme).
- **`light.*` entities**: One per Govee device with RGB color, brightness, and `effect_list` containing all saved presets and animations.
- **`select.*_preset` entities**: Quick preset/animation switcher for dashboards and automations.
- **`button.*` entities**: `Scan LAN` and `Stop All Animations`.
- **Services**:
  - `govee_studio.apply_preset`
  - `govee_studio.play_animation`
  - `govee_studio.stop_animation`
  - `govee_studio.set_segment_colors`
  - `govee_studio.scan_lan`

## H60A1 Dual-Zone & Warm White Tip

Because Govee's segment protocol operates in RGB rather than switching the dedicated white diode, Govee Studio includes calibrated **Warm White RGB swatches (`2200K`–`5000K`)** tuned to match standard ceiling light warmth on the center main panel while the 13 outer ring segments display colors or animations.

## Web Preview

This repository also includes the standalone interactive React + Express preview app (`npm install && npm run dev`) for designing presets and animations with a built-in simulator outside Home Assistant.
