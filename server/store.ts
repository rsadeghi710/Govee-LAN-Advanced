import fs from 'fs';
import path from 'path';
import type {
  GoveeDevice,
  LightAnimation,
  Preset,
  StoreData,
} from '../src/types/govee';

const HA_DATA_DIR = '/data';
const USE_HA_DATA = (() => {
  try {
    return fs.existsSync(HA_DATA_DIR) && fs.statSync(HA_DATA_DIR).isDirectory();
  } catch {
    return false;
  }
})();

export const DATA_DIR = USE_HA_DATA ? HA_DATA_DIR : path.resolve(process.cwd(), 'data');
export const STORE_FILE = path.join(DATA_DIR, 'store.json');
export const HA_OPTIONS_FILE = path.join(HA_DATA_DIR, 'options.json');

function createDefaultRing(palette: string[]): string[] {
  return Array.from({ length: 13 }, (_, i) => palette[i % palette.length]);
}

export function createSeedData(): StoreData {
  const sunsetRing = [
    '#FF6B35',
    '#FF7F3E',
    '#FF9248',
    '#FFA64D',
    '#FFBA5A',
    '#FF9248',
    '#F95738',
    '#EE4266',
    '#D93B75',
    '#B53A8A',
    '#9B3EA8',
    '#D94B6F',
    '#F45D48',
  ];

  const oceanRing = [
    '#0284C7',
    '#03A9F4',
    '#06B6D4',
    '#14B8A6',
    '#0EA5E9',
    '#38BDF8',
    '#2563EB',
    '#1D4ED8',
    '#3B82F6',
    '#0EA5E9',
    '#06B6D4',
    '#0891B2',
    '#0284C7',
  ];

  const auroraRing = [
    '#10B981',
    '#14B8A6',
    '#06B6D4',
    '#0EA5E9',
    '#3B82F6',
    '#6366F1',
    '#8B5CF6',
    '#A855F7',
    '#6366F1',
    '#3B82F6',
    '#06B6D4',
    '#10B981',
    '#34D399',
  ];

  const warmRing = createDefaultRing(['#FFB86C']);

  const devices: GoveeDevice[] = [
    {
      id: 'h60a1-living',
      name: 'Living Room Ceiling',
      sku: 'H60A1',
      room: 'Living Room',
      ip: '192.168.1.41',
      port: 4003,
      layoutType: 'ceiling_ring_main',
      ringSegmentCount: 13,
      segmentCount: 13,
      lanEnabled: true,
      simulated: true,
      protocolMode: 'ptReal',
      power: true,
      brightness: 90,
      ringBrightness: 85,
      mainBrightness: 90,
      segments: sunsetRing,
      mainColor: '#FFB86C',
      activePresetId: 'preset-cozy-sunset',
      activeAnimationId: null,
      lastSeen: new Date().toISOString(),
      online: true,
    },
    {
      id: 'h60a1-bedroom',
      name: 'Bedroom Ceiling',
      sku: 'H60A1',
      room: 'Bedroom',
      ip: '192.168.1.42',
      port: 4003,
      layoutType: 'ceiling_ring_main',
      ringSegmentCount: 13,
      segmentCount: 13,
      lanEnabled: true,
      simulated: true,
      protocolMode: 'ptReal',
      power: true,
      brightness: 70,
      ringBrightness: 65,
      mainBrightness: 75,
      segments: warmRing,
      mainColor: '#FFA64D',
      activePresetId: 'preset-warm-2700',
      activeAnimationId: null,
      lastSeen: new Date().toISOString(),
      online: true,
    },
    {
      id: 'h6199-desk-strip',
      name: 'Desk Backlight Strip',
      sku: 'H61A1',
      room: 'Office',
      ip: '192.168.1.54',
      port: 4003,
      layoutType: 'strip',
      ringSegmentCount: 10,
      segmentCount: 10,
      lanEnabled: false,
      simulated: true,
      protocolMode: 'razer',
      power: true,
      brightness: 75,
      ringBrightness: 75,
      mainBrightness: 75,
      segments: oceanRing.slice(0, 10),
      mainColor: '#03A9F4',
      activePresetId: 'preset-calm-ocean',
      activeAnimationId: null,
      lastSeen: new Date().toISOString(),
      online: true,
    },
    {
      id: 'h6008-hall-bulb',
      name: 'Hallway Accent Bulb',
      sku: 'H6008',
      room: 'Hallway',
      ip: '192.168.1.63',
      port: 4003,
      layoutType: 'bulb',
      ringSegmentCount: 1,
      segmentCount: 1,
      lanEnabled: false,
      simulated: true,
      protocolMode: 'standard',
      power: true,
      brightness: 55,
      ringBrightness: 55,
      mainBrightness: 55,
      segments: ['#FFC98B'],
      mainColor: '#FFC98B',
      activePresetId: 'preset-warm-3000',
      activeAnimationId: null,
      lastSeen: new Date().toISOString(),
      online: true,
    },
  ];

  const presets: Preset[] = [
    {
      id: 'preset-warm-2700',
      name: '2700K Standard Warm',
      description: 'Calibrated RGB warm white matching a classic incandescent ceiling light.',
      category: 'warm_white',
      tags: ['warm', 'daily', 'h60a1'],
      layoutType: 'ceiling_ring_main',
      ringColors: createDefaultRing(['#FFB86C']),
      mainColor: '#FFB86C',
      ringBrightness: 75,
      mainBrightness: 90,
      isFavorite: true,
      createdAt: new Date(Date.now() - 86400000 * 6).toISOString(),
    },
    {
      id: 'preset-warm-3000',
      name: '3000K Evening Neutral',
      description: 'Clean warm-neutral illumination for living spaces and reading.',
      category: 'warm_white',
      tags: ['warm', 'reading'],
      layoutType: 'ceiling_ring_main',
      ringColors: createDefaultRing(['#FFC98B']),
      mainColor: '#FFC98B',
      ringBrightness: 80,
      mainBrightness: 95,
      isFavorite: false,
      createdAt: new Date(Date.now() - 86400000 * 5).toISOString(),
    },
    {
      id: 'preset-candlelight',
      name: '2200K Night Wind-Down',
      description: 'Soft candlelight main panel with dimmed amber outer ring.',
      category: 'warm_white',
      tags: ['night', 'amber', 'bedroom'],
      layoutType: 'ceiling_ring_main',
      ringColors: createDefaultRing(['#E66F24', '#FF9338']),
      mainColor: '#FFA64D',
      ringBrightness: 30,
      mainBrightness: 45,
      isFavorite: true,
      createdAt: new Date(Date.now() - 86400000 * 4).toISOString(),
    },
    {
      id: 'preset-cozy-sunset',
      name: 'Sunset Ring + Warm Main',
      description: 'Amber-coral outer halo with a natural 2700K center panel.',
      category: 'static',
      tags: ['dual-zone', 'sunset', 'living room'],
      layoutType: 'ceiling_ring_main',
      ringColors: sunsetRing,
      mainColor: '#FFB86C',
      ringBrightness: 85,
      mainBrightness: 90,
      isFavorite: true,
      createdAt: new Date(Date.now() - 86400000 * 3).toISOString(),
    },
    {
      id: 'preset-calm-ocean',
      name: 'Nordic Sky Ring',
      description: 'Crisp blue-cyan halo paired with neutral 4000K main illumination.',
      category: 'static',
      tags: ['focus', 'cool', 'dual-zone'],
      layoutType: 'ceiling_ring_main',
      ringColors: oceanRing,
      mainColor: '#FFECD2',
      ringBrightness: 70,
      mainBrightness: 85,
      isFavorite: false,
      createdAt: new Date(Date.now() - 86400000 * 2).toISOString(),
    },
    {
      id: 'preset-cinema-dim',
      name: 'Cinema Halo',
      description: 'Subtle indigo outer ring with ultra-low warm center glow.',
      category: 'static',
      tags: ['movie', 'night', 'dim'],
      layoutType: 'ceiling_ring_main',
      ringColors: createDefaultRing(['#1D4ED8', '#312E81', '#4338CA']),
      mainColor: '#FF9338',
      ringBrightness: 35,
      mainBrightness: 10,
      isFavorite: true,
      createdAt: new Date(Date.now() - 86400000).toISOString(),
    },
    {
      id: 'preset-anim-sunset',
      name: 'Animated Sunset Chase',
      description: 'Smoothly rotates coral and amber around the outer ring while main stays warm.',
      category: 'animation',
      tags: ['motion', 'sunset', 'loop'],
      layoutType: 'ceiling_ring_main',
      ringColors: sunsetRing,
      mainColor: '#FFB86C',
      ringBrightness: 85,
      mainBrightness: 80,
      animationId: 'anim-sunset-chase',
      isFavorite: true,
      createdAt: new Date().toISOString(),
    },
  ];

  const animations: LightAnimation[] = [
    {
      id: 'anim-sunset-chase',
      name: 'Sunset Ring Chase',
      description: 'Warm amber-to-coral gradient slowly orbiting the outer H60A1 ring while keeping the center panel at calm 2700K.',
      durationMs: 8000,
      fps: 8,
      loop: true,
      interpolation: 'wave',
      targetLayout: 'ceiling_ring_main',
      isFavorite: true,
      createdAt: new Date(Date.now() - 86400000 * 3).toISOString(),
      keyframes: [
        {
          id: 'kf-sc-1',
          timeMs: 0,
          ringColors: sunsetRing,
          mainColor: '#FFB86C',
          ringBrightness: 85,
          mainBrightness: 80,
        },
        {
          id: 'kf-sc-2',
          timeMs: 4000,
          ringColors: [...sunsetRing.slice(6), ...sunsetRing.slice(0, 6)],
          mainColor: '#FFA64D',
          ringBrightness: 90,
          mainBrightness: 76,
        },
      ],
    },
    {
      id: 'anim-aurora-drift',
      name: 'Aurora Drift',
      description: 'Emerald, cyan, and violet tones gliding gently around the ring with a soft 3500K neutral main light.',
      durationMs: 10000,
      fps: 8,
      loop: true,
      interpolation: 'ease',
      targetLayout: 'ceiling_ring_main',
      isFavorite: true,
      createdAt: new Date(Date.now() - 86400000 * 2).toISOString(),
      keyframes: [
        {
          id: 'kf-ad-1',
          timeMs: 0,
          ringColors: auroraRing,
          mainColor: '#FFDDB0',
          ringBrightness: 80,
          mainBrightness: 55,
        },
        {
          id: 'kf-ad-2',
          timeMs: 3300,
          ringColors: [...auroraRing.slice(4), ...auroraRing.slice(0, 4)],
          mainColor: '#FFECD2',
          ringBrightness: 88,
          mainBrightness: 50,
        },
        {
          id: 'kf-ad-3',
          timeMs: 6600,
          ringColors: [...auroraRing.slice(9), ...auroraRing.slice(0, 9)],
          mainColor: '#FFDDB0',
          ringBrightness: 75,
          mainBrightness: 58,
        },
      ],
    },
    {
      id: 'anim-warm-breathe',
      name: 'Cozy Warm Breathing',
      description: 'Slow, calming pulse between 2200K candlelight and 2700K warm white across both zones.',
      durationMs: 6000,
      fps: 6,
      loop: true,
      interpolation: 'ease',
      targetLayout: 'ceiling_ring_main',
      isFavorite: false,
      createdAt: new Date(Date.now() - 86400000).toISOString(),
      keyframes: [
        {
          id: 'kf-wb-1',
          timeMs: 0,
          ringColors: createDefaultRing(['#FF9338']),
          mainColor: '#FFA64D',
          ringBrightness: 38,
          mainBrightness: 45,
        },
        {
          id: 'kf-wb-2',
          timeMs: 3000,
          ringColors: createDefaultRing(['#FFC98B']),
          mainColor: '#FFB86C',
          ringBrightness: 82,
          mainBrightness: 85,
        },
      ],
    },
  ];

  // Read optional Home Assistant /data/options.json on first boot
  let haOptions: Record<string, unknown> = {};
  if (fs.existsSync(HA_OPTIONS_FILE)) {
    try {
      haOptions = JSON.parse(fs.readFileSync(HA_OPTIONS_FILE, 'utf-8'));
    } catch {
      haOptions = {};
    }
  }

  return {
    devices,
    presets,
    animations,
    settings: {
      theme: 'dark',
      haBaseUrl: String(haOptions.ha_base_url || 'http://homeassistant.local:8123'),
      mqtt: {
        enabled: Boolean(haOptions.mqtt_enabled ?? false),
        host: String(haOptions.mqtt_host || 'core-mosquitto'),
        port: Number(haOptions.mqtt_port || 1883),
        username: String(haOptions.mqtt_username || ''),
        password: String(haOptions.mqtt_password || ''),
        discoveryPrefix: String(haOptions.mqtt_discovery_prefix || 'homeassistant'),
        clientId: 'govee-studio-ha-addon',
        connected: false,
        lastError: null,
        lastPublishedAt: null,
      },
      lan: {
        bindAddress: String(haOptions.lan_bind_address || '0.0.0.0'),
        multicastAddress: '239.255.255.250',
        discoveryPort: 4001,
        listenPort: 4002,
        commandPort: 4003,
        defaultFps: Number(haOptions.default_fps || 8),
        sandboxFallback: true,
      },
    },
  };
}

export function loadStore(): StoreData {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (!fs.existsSync(STORE_FILE)) {
      const seed = createSeedData();
      saveStore(seed);
      return seed;
    }
    const raw = fs.readFileSync(STORE_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as StoreData;
    if (!parsed.devices || !parsed.presets || !parsed.animations || !parsed.settings) {
      const seed = createSeedData();
      saveStore(seed);
      return seed;
    }
    // Always reset runtime-only connection flag on startup
    parsed.settings.mqtt.connected = false;
    return parsed;
  } catch {
    return createSeedData();
  }
}

export function saveStore(data: StoreData): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const tempFile = `${STORE_FILE}.tmp`;
    fs.writeFileSync(tempFile, JSON.stringify(data, null, 2), 'utf-8');
    fs.renameSync(tempFile, STORE_FILE);
  } catch (err) {
    console.error('[store] Failed to persist store:', err);
  }
}
