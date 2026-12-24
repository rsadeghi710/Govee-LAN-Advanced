"""Constants for the Govee Studio Home Assistant integration."""

DOMAIN = "govee_studio"
NAME = "Govee Studio"
STORAGE_KEY = "govee_studio_store"
STORAGE_VERSION = 1

PANEL_URL_PATH = "govee-studio"
PANEL_STATIC_URL = "/govee_studio_static"
PANEL_TITLE = "Govee Studio"
PANEL_ICON = "mdi:ceiling-light-multiple-outline"

MULTICAST_ADDR = "239.255.255.250"
DISCOVERY_PORT = 4001
LISTEN_PORT = 4002
COMMAND_PORT = 4003
DEFAULT_FPS = 8

PLATFORMS = ["light", "select", "button"]

# Calibrated RGB approximations tuned for Govee H60A1 RGBIC diodes
WARM_WHITE_SWATCHES = [
    {"id": "ww-2200", "name": "Candlelight", "kelvin": 2200, "hex": "#FF9338"},
    {"id": "ww-2500", "name": "Soft Amber", "kelvin": 2500, "hex": "#FFA64D"},
    {"id": "ww-2700", "name": "Warm White", "kelvin": 2700, "hex": "#FFB86C"},
    {"id": "ww-3000", "name": "Halogen Warm", "kelvin": 3000, "hex": "#FFC98B"},
    {"id": "ww-3500", "name": "Neutral Warm", "kelvin": 3500, "hex": "#FFDDB0"},
    {"id": "ww-4000", "name": "Crisp Neutral", "kelvin": 4000, "hex": "#FFECD2"},
    {"id": "ww-5000", "name": "Soft Daylight", "kelvin": 5000, "hex": "#FFF6E8"},
]

DEFAULT_SUNSET_RING = [
    "#FF6B35", "#FF7F3E", "#FF9248", "#FFA64D", "#FFBA5A",
    "#FF9248", "#F95738", "#EE4266", "#D93B75", "#B53A8A",
    "#9B3EA8", "#D94B6F", "#F45D48",
]

DEFAULT_OCEAN_RING = [
    "#0284C7", "#03A9F4", "#06B6D4", "#14B8A6", "#0EA5E9",
    "#38BDF8", "#2563EB", "#1D4ED8", "#3B82F6", "#0EA5E9",
    "#06B6D4", "#0891B2", "#0284C7",
]

DEFAULT_AURORA_RING = [
    "#10B981", "#14B8A6", "#06B6D4", "#0EA5E9", "#3B82F6",
    "#6366F1", "#8B5CF6", "#A855F7", "#6366F1", "#3B82F6",
    "#06B6D4", "#10B981", "#34D399",
]

DEFAULT_RAINBOW_RING = [
    "#FF0080", "#FF00FF", "#9D00FF", "#4B00FF", "#0066FF",
    "#00CCFF", "#00FFCC", "#00FF66", "#80FF00", "#FFEE00",
    "#FF9900", "#FF3300", "#FF0040",
]

# Govee local LAN Razer / DreamView mode enable/disable frames (UDP 4003)
RAZER_ENABLE_PT = "uwABsQEK"   # BB 00 01 B1 01 0A
RAZER_DISABLE_PT = "uwABsQAL"  # BB 00 01 B1 00 0B
RAZER_KEEPALIVE_SECONDS = 20.0
