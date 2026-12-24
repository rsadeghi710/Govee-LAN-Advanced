export type DeviceLayoutType =
  | 'ceiling_ring_main'
  | 'strip'
  | 'bar'
  | 'matrix'
  | 'bulb';

export type ProtocolMode = 'standard' | 'ptReal' | 'razer';

export type InterpolationMode = 'linear' | 'step' | 'ease' | 'wave';

export type PresetCategory = 'static' | 'warm_white' | 'animation';

export type ThemeMode = 'light' | 'dark';

export interface GoveeDevice {
  id: string;
  name: string;
  sku: string;
  room: string;
  ip: string;
  port: number;
  layoutType: DeviceLayoutType;
  ringSegmentCount: number;
  segmentCount: number;
  lanEnabled: boolean;
  simulated: boolean;
  protocolMode: ProtocolMode;
  power: boolean;
  brightness: number; // 0-100 master
  ringBrightness: number; // 0-100 ring/segment zone
  mainBrightness: number; // 0-100 main light panel
  segments: string[]; // hex colors per segment (outer ring for H60A1)
  mainColor: string; // hex color for H60A1 main downlight or bulb color
  activePresetId?: string | null;
  activeAnimationId?: string | null;
  lastSeen?: string;
  online?: boolean;
  matrixCols?: number;
  matrixRows?: number;
}

export interface Preset {
  id: string;
  name: string;
  description?: string;
  category: PresetCategory;
  tags: string[];
  layoutType: DeviceLayoutType;
  ringColors: string[];
  mainColor: string;
  ringBrightness: number;
  mainBrightness: number;
  animationId?: string;
  isFavorite: boolean;
  createdAt: string;
}

export interface AnimationKeyframe {
  id: string;
  timeMs: number;
  ringColors: string[];
  mainColor: string;
  ringBrightness: number;
  mainBrightness: number;
}

export interface LightAnimation {
  id: string;
  name: string;
  description: string;
  durationMs: number;
  fps: number;
  loop: boolean;
  interpolation: InterpolationMode;
  targetLayout: DeviceLayoutType;
  keyframes: AnimationKeyframe[];
  isFavorite: boolean;
  createdAt: string;
}

export interface MqttConfig {
  enabled: boolean;
  host: string;
  port: number;
  username: string;
  password: string;
  discoveryPrefix: string;
  clientId: string;
  connected: boolean;
  lastError?: string | null;
  lastPublishedAt?: string | null;
}

export interface LanConfig {
  bindAddress: string;
  multicastAddress: string;
  discoveryPort: number;
  listenPort: number;
  commandPort: number;
  defaultFps: number;
  sandboxFallback: boolean;
}

export interface AppSettings {
  theme: ThemeMode;
  mqtt: MqttConfig;
  lan: LanConfig;
  haBaseUrl: string;
}

export interface ActivePlayback {
  animationId: string;
  animationName: string;
  targetDeviceIds: string[];
  startedAt: number;
  durationMs: number;
  fps: number;
  loop: boolean;
  interpolation: InterpolationMode;
  progressMs: number;
  playing: boolean;
}

export interface StoreData {
  devices: GoveeDevice[];
  presets: Preset[];
  animations: LightAnimation[];
  settings: AppSettings;
}

export interface WarmWhiteSwatch {
  id: string;
  name: string;
  kelvin: number;
  hex: string;
  note: string;
}

/**
 * Calibrated RGB approximations of warm-to-neutral white light specifically tuned
 * for Govee RGBIC diodes (where dedicated white diodes are unavailable in segment mode).
 */
export const WARM_WHITE_SWATCHES: WarmWhiteSwatch[] = [
  {
    id: 'ww-2200',
    name: 'Candlelight',
    kelvin: 2200,
    hex: '#FF9338',
    note: 'Deep amber evening glow',
  },
  {
    id: 'ww-2500',
    name: 'Soft Amber',
    kelvin: 2500,
    hex: '#FFA64D',
    note: 'Cozy late-night unwind',
  },
  {
    id: 'ww-2700',
    name: 'Warm White',
    kelvin: 2700,
    hex: '#FFB86C',
    note: 'Closest match to standard warm bulb',
  },
  {
    id: 'ww-3000',
    name: 'Halogen Warm',
    kelvin: 3000,
    hex: '#FFC98B',
    note: 'Clean living-room warm white',
  },
  {
    id: 'ww-3500',
    name: 'Neutral Warm',
    kelvin: 3500,
    hex: '#FFDDB0',
    note: 'Balanced reading & kitchen light',
  },
  {
    id: 'ww-4000',
    name: 'Crisp Neutral',
    kelvin: 4000,
    hex: '#FFECD2',
    note: 'Focus and daytime clarity',
  },
  {
    id: 'ww-5000',
    name: 'Soft Daylight',
    kelvin: 5000,
    hex: '#FFF6E8',
    note: 'Bright cool-neutral daylight',
  },
];

export const LAYOUT_LABELS: Record<DeviceLayoutType, string> = {
  ceiling_ring_main: 'H60A1 Ceiling (Ring + Main)',
  strip: 'RGBIC Light Strip',
  bar: 'RGBIC Light Bar',
  matrix: 'Matrix / Curtain Grid',
  bulb: 'Single-Zone Bulb',
};

export const PROTOCOL_LABELS: Record<ProtocolMode, string> = {
  standard: 'Standard LAN (JSON)',
  ptReal: 'Segmented ptReal (UDP)',
  razer: 'Razer Stream (UDP)',
};

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function normalizeHex(hex: string): string {
  const cleaned = hex.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    return (
      '#' +
      cleaned
        .split('')
        .map((c) => c + c)
        .join('')
        .toUpperCase()
    );
  }
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return '#' + cleaned.toUpperCase();
  }
  return '#FFB86C';
}

export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const n = normalizeHex(hex).slice(1);
  return {
    r: parseInt(n.slice(0, 2), 16),
    g: parseInt(n.slice(2, 4), 16),
    b: parseInt(n.slice(4, 6), 16),
  };
}

export function rgbToHex(r: number, g: number, b: number): string {
  const toByte = (v: number) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0');
  return `#${toByte(r)}${toByte(g)}${toByte(b)}`.toUpperCase();
}

export function hexToHsv(hex: string): { h: number; s: number; v: number } {
  const { r, g, b } = hexToRgb(hex);
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === rn) h = ((gn - bn) / d) % 6;
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  const s = max === 0 ? 0 : (d / max) * 100;
  const v = max * 100;
  return { h: Math.round(h), s: Math.round(s), v: Math.round(v) };
}

export function hsvToHex(h: number, s: number, v: number): string {
  const sn = clamp(s, 0, 100) / 100;
  const vn = clamp(v, 0, 100) / 100;
  const hh = ((h % 360) + 360) % 360;
  const c = vn * sn;
  const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
  const m = vn - c;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hh < 60) [r, g, b] = [c, x, 0];
  else if (hh < 120) [r, g, b] = [x, c, 0];
  else if (hh < 180) [r, g, b] = [0, c, x];
  else if (hh < 240) [r, g, b] = [0, x, c];
  else if (hh < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return rgbToHex((r + m) * 255, (g + m) * 255, (b + m) * 255);
}

export function interpolateColor(hexA: string, hexB: string, t: number): string {
  const tt = clamp(t, 0, 1);
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  return rgbToHex(
    a.r + (b.r - a.r) * tt,
    a.g + (b.g - a.g) * tt,
    a.b + (b.b - a.b) * tt
  );
}

export function easeInOut(t: number): number {
  const tt = clamp(t, 0, 1);
  return tt < 0.5 ? 2 * tt * tt : 1 - Math.pow(-2 * tt + 2, 2) / 2;
}

export function resizeColorArray(colors: string[], count: number, fallback = '#FFB86C'): string[] {
  if (count <= 0) return [];
  if (colors.length === 0) return Array.from({ length: count }, () => fallback);
  if (colors.length === count) return colors.slice();
  return Array.from({ length: count }, (_, i) => {
    const pos = (i / Math.max(1, count - 1)) * Math.max(0, colors.length - 1);
    const idx = Math.min(colors.length - 1, Math.round(pos));
    return colors[idx] || fallback;
  });
}

export function sampleAnimationFrame(
  animation: LightAnimation,
  timeMs: number,
  targetSegmentCount = 13
): {
  ringColors: string[];
  mainColor: string;
  ringBrightness: number;
  mainBrightness: number;
} {
  const sorted = [...animation.keyframes].sort((a, b) => a.timeMs - b.timeMs);
  if (sorted.length === 0) {
    return {
      ringColors: Array.from({ length: targetSegmentCount }, () => '#FFB86C'),
      mainColor: '#FFB86C',
      ringBrightness: 80,
      mainBrightness: 80,
    };
  }
  const duration = Math.max(200, animation.durationMs);
  const wrapped = animation.loop
    ? ((timeMs % duration) + duration) % duration
    : clamp(timeMs, 0, duration);

  if (sorted.length === 1) {
    const only = sorted[0];
    return {
      ringColors: resizeColorArray(only.ringColors, targetSegmentCount),
      mainColor: only.mainColor,
      ringBrightness: only.ringBrightness,
      mainBrightness: only.mainBrightness,
    };
  }

  let a = sorted[sorted.length - 1];
  let b = sorted[0];
  let segDuration = duration - a.timeMs + b.timeMs;
  let elapsed = wrapped >= a.timeMs ? wrapped - a.timeMs : duration - a.timeMs + wrapped;

  for (let i = 0; i < sorted.length - 1; i++) {
    if (wrapped >= sorted[i].timeMs && wrapped <= sorted[i + 1].timeMs) {
      a = sorted[i];
      b = sorted[i + 1];
      segDuration = Math.max(1, b.timeMs - a.timeMs);
      elapsed = wrapped - a.timeMs;
      break;
    }
  }

  const rawT = segDuration <= 0 ? 0 : clamp(elapsed / segDuration, 0, 1);
  let t = rawT;
  if (animation.interpolation === 'step') t = 0;
  else if (animation.interpolation === 'ease') t = easeInOut(rawT);
  else if (animation.interpolation === 'wave') t = 0.5 - 0.5 * Math.cos(rawT * Math.PI);

  const ringA = resizeColorArray(a.ringColors, targetSegmentCount);
  const ringB = resizeColorArray(b.ringColors, targetSegmentCount);

  if (animation.interpolation === 'wave') {
    const shift = (wrapped / duration) * targetSegmentCount;
    const rotated = Array.from({ length: targetSegmentCount }, (_, i) => {
      const idx = (i - Math.floor(shift) + targetSegmentCount * 10) % targetSegmentCount;
      const frac = shift - Math.floor(shift);
      const nextIdx = (idx - 1 + targetSegmentCount) % targetSegmentCount;
      return interpolateColor(
        interpolateColor(ringA[idx], ringB[idx], t),
        interpolateColor(ringA[nextIdx], ringB[nextIdx], t),
        frac
      );
    });
    return {
      ringColors: rotated,
      mainColor: interpolateColor(a.mainColor, b.mainColor, t),
      ringBrightness: Math.round(a.ringBrightness + (b.ringBrightness - a.ringBrightness) * t),
      mainBrightness: Math.round(a.mainBrightness + (b.mainBrightness - a.mainBrightness) * t),
    };
  }

  return {
    ringColors: ringA.map((col, idx) => interpolateColor(col, ringB[idx], t)),
    mainColor: interpolateColor(a.mainColor, b.mainColor, t),
    ringBrightness: Math.round(a.ringBrightness + (b.ringBrightness - a.ringBrightness) * t),
    mainBrightness: Math.round(a.mainBrightness + (b.mainBrightness - a.mainBrightness) * t),
  };
}
